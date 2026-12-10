import binascii
import logging

from django.contrib.auth import (
    authenticate,
    get_user_model,
    login,
    logout,
    update_session_auth_hash,
)
from django.contrib.auth.tokens import default_token_generator
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.utils.encoding import force_str
from django.utils.http import urlsafe_base64_decode
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .permissions import IsTechnician
from .serializers import (
    CurrentUserSerializer,
    LoginSerializer,
    PasswordChangeSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
    TechnicianAccountCreateSerializer,
    TechnicianAccountSerializer,
    TechnicianAccountUpdateSerializer,
    TechnicianProfileSerializer,
)
from .services import (
    TechnicianAccountRuleError,
    clear_login_failures,
    create_technician_account,
    deactivate_technician_account,
    login_failure_key,
    login_is_locked,
    record_login_failure,
    restore_technician_account,
    send_technician_password_reset,
)

logger = logging.getLogger(__name__)
User = get_user_model()


@method_decorator(never_cache, name='dispatch')
@method_decorator(ensure_csrf_cookie, name='dispatch')
class CsrfToken(APIView):
    # Anonymous clients need a token before submitting credentials.
    permission_classes = (AllowAny,)

    def get(self, request):
        return Response({'csrfToken': get_token(request)})


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class Login(APIView):
    # Signing in is public; dispatch explicitly protects anonymous POSTs too.
    permission_classes = (AllowAny,)

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        key = login_failure_key(request, serializer.validated_data['username'])
        user = None if login_is_locked(key) else authenticate(request=request, **serializer.validated_data)
        if user is None or user.role != User.Role.TECHNICIAN:
            record_login_failure(key)
            return Response(
                {'non_field_errors': ['Incorrect username or password.']}, status=400
            )
        clear_login_failures(key)
        login(request, user)
        return Response(CurrentUserSerializer(user).data)


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class Logout(APIView):
    # Idempotent logout also lets an already expired session be cleared.
    permission_classes = (AllowAny,)

    def post(self, request):
        logout(request)
        return Response(status=204)


@method_decorator(never_cache, name='dispatch')
class CurrentUser(APIView):
    def get(self, request):
        return Response(CurrentUserSerializer(request.user).data)


@method_decorator(never_cache, name='dispatch')
class TechnicianProfile(APIView):
    permission_classes = (IsAuthenticated, IsTechnician)

    def get(self, request):
        return Response(TechnicianProfileSerializer(request.user).data)

    def patch(self, request):
        serializer = TechnicianProfileSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class ChangePassword(APIView):
    permission_classes = (IsAuthenticated, IsTechnician)

    def post(self, request):
        serializer = PasswordChangeSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        request.user.set_password(serializer.validated_data['new_password'])
        request.user.save(update_fields=('password',))
        update_session_auth_hash(request, request.user)
        return Response({'detail': 'Password changed successfully.'})


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class PasswordResetRequest(APIView):
    permission_classes = (AllowAny,)

    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            send_technician_password_reset(serializer.validated_data['email'])
        except Exception:
            # Keep the response identical for known and unknown accounts; log no reset data.
            logger.exception('Could not send a technician password reset email.')
        return Response(
            {'detail': 'If an active technician account uses that email, a reset link has been sent.'},
            status=202,
        )


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class PasswordResetConfirm(APIView):
    permission_classes = (AllowAny,)

    def post(self, request):
        uid = request.data.get('uid', '')
        token = request.data.get('token', '')
        if not isinstance(uid, str) or not isinstance(token, str):
            return Response({'detail': 'This reset link is invalid or has expired.'}, status=400)
        try:
            user_id = force_str(urlsafe_base64_decode(uid))
            user = User.objects.get(pk=user_id, role=User.Role.TECHNICIAN, is_active=True)
        except (binascii.Error, TypeError, ValueError, OverflowError, User.DoesNotExist):
            return Response({'detail': 'This reset link is invalid or has expired.'}, status=400)
        if not default_token_generator.check_token(user, token):
            return Response({'detail': 'This reset link is invalid or has expired.'}, status=400)
        serializer = PasswordResetConfirmSerializer(
            data=request.data, context={'user': user},
        )
        serializer.is_valid(raise_exception=True)
        user.set_password(serializer.validated_data['new_password'])
        user.save(update_fields=('password',))
        return Response({'detail': 'Password reset successfully.'})


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class TechnicianAccounts(APIView):
    permission_classes = (IsAuthenticated, IsTechnician)

    def get(self, request):
        accounts = User.objects.filter(role=User.Role.TECHNICIAN).order_by('first_name', 'last_name', 'username')
        return Response(TechnicianAccountSerializer(accounts, many=True).data)

    def post(self, request):
        serializer = TechnicianAccountCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            payload = dict(serializer.validated_data)
            payload.pop('confirm_password')
            account = create_technician_account(**payload)
        except TechnicianAccountRuleError as exc:
            return Response(exc.errors, status=exc.status)
        return Response(TechnicianAccountSerializer(account).data, status=201)


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class UpdateTechnicianAccount(APIView):
    """Update permitted profile fields for an existing Technician account."""

    permission_classes = (IsAuthenticated, IsTechnician)

    def patch(self, request, user_id):
        if request.user.pk == user_id:
            return Response(
                {'detail': 'Update your own profile in Account Settings.'},
                status=403,
            )

        try:
            account = User.objects.get(pk=user_id, role=User.Role.TECHNICIAN)
        except User.DoesNotExist:
            return Response({'detail': 'Technician account not found.'}, status=404)

        serializer = TechnicianAccountUpdateSerializer(
            account, data=request.data, partial=True,
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(TechnicianAccountSerializer(account).data)


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class DeactivateTechnicianAccount(APIView):
    permission_classes = (IsAuthenticated, IsTechnician)

    def post(self, request, user_id):
        try:
            account = deactivate_technician_account(user_id=user_id, actor_id=request.user.pk)
        except TechnicianAccountRuleError as exc:
            return Response(exc.errors, status=exc.status)
        return Response(TechnicianAccountSerializer(account).data)


@method_decorator(never_cache, name='dispatch')
@method_decorator(csrf_protect, name='dispatch')
class RestoreTechnicianAccount(APIView):
    permission_classes = (IsAuthenticated, IsTechnician)

    def post(self, request, user_id):
        try:
            account = restore_technician_account(user_id=user_id)
        except TechnicianAccountRuleError as exc:
            return Response(exc.errors, status=exc.status)
        return Response(TechnicianAccountSerializer(account).data)
