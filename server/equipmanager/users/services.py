from datetime import timedelta
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone
from django.utils.crypto import salted_hmac
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

from .models import LoginFailureWindow, User

FAILED_LOGIN_LIMIT = 5
FAILED_LOGIN_WINDOW = timedelta(minutes=15)
FAILED_LOGIN_COOLDOWN = timedelta(minutes=15)


def login_failure_key(request, username):
    """Return an HMAC key so usernames and IP addresses are not stored in the table."""
    address = request.META.get('REMOTE_ADDR', '')
    value = f'{username.strip().casefold()}\0{address}'
    return salted_hmac('users.login-failure-window', value, secret=settings.SECRET_KEY).hexdigest()


@transaction.atomic
def login_is_locked(key, *, now=None):
    now = now or timezone.now()
    window = LoginFailureWindow.objects.select_for_update().filter(pk=key).first()
    if window is None:
        return False
    if window.locked_until and window.locked_until > now:
        return True
    if window.window_started_at + FAILED_LOGIN_WINDOW <= now:
        window.failed_attempts = 0
        window.window_started_at = now
        window.locked_until = None
        window.save(update_fields=('failed_attempts', 'window_started_at', 'locked_until', 'updated_at'))
    return False


@transaction.atomic
def record_login_failure(key, *, now=None):
    now = now or timezone.now()
    LoginFailureWindow.objects.get_or_create(
        key=key,
        defaults={'failed_attempts': 0, 'window_started_at': now},
    )
    window = LoginFailureWindow.objects.select_for_update().get(pk=key)
    if window.locked_until and window.locked_until > now:
        return
    if window.window_started_at + FAILED_LOGIN_WINDOW <= now:
        window.failed_attempts = 0
        window.window_started_at = now
        window.locked_until = None
    window.failed_attempts += 1
    if window.failed_attempts >= FAILED_LOGIN_LIMIT:
        window.locked_until = now + FAILED_LOGIN_COOLDOWN
    window.save(update_fields=('failed_attempts', 'window_started_at', 'locked_until', 'updated_at'))


def clear_login_failures(key):
    LoginFailureWindow.objects.filter(pk=key).delete()


def send_technician_password_reset(email):
    """Send a one-hour reset link, if the email belongs to an active technician."""
    users = User.objects.filter(
        email__iexact=email,
        role=User.Role.TECHNICIAN,
        is_active=True,
    ).order_by('pk')
    frontend_url = settings.FRONTEND_BASE_URL.rstrip('/')
    for user in users:
        if not user.has_usable_password():
            continue
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        query = urlencode({'uid': uid, 'token': token})
        reset_url = f'{frontend_url}/reset-password?{query}'
        send_mail(
            subject='Reset your ECE Equipment Manager password',
            message=(
                'A password reset was requested for your ECE Equipment Manager account. '
                f'Use this one-time link within one hour: {reset_url}\n\n'
                'If you did not request this, you can ignore this email.'
            ),
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[user.email],
            fail_silently=False,
        )
class TechnicianAccountRuleError(Exception):
    def __init__(self, field, message, *, status=400):
        self.errors = {field: [message]}
        self.status = status
        super().__init__(message)


@transaction.atomic
def create_technician_account(*, username, first_name, last_name='', email, password):
    """Create a regular EMS technician account with a Django-hashed password."""
    # Serialize technician creation with account deactivation while at least one
    # active technician exists, closing the case-insensitive duplicate-check race.
    User.objects.select_for_update().filter(
        role=User.Role.TECHNICIAN, is_active=True,
    ).order_by('pk').first()
    if User.objects.filter(username__iexact=username).exists():
        raise TechnicianAccountRuleError('username', 'A user with this username already exists.')
    return User.objects.create_user(
        username=username,
        password=password,
        first_name=first_name,
        last_name=last_name,
        email=email,
        role=User.Role.TECHNICIAN,
        is_active=True,
        is_staff=False,
        is_superuser=False,
    )



@transaction.atomic
def deactivate_technician_account(*, user_id, actor_id):
    """Deactivate a technician without deleting their account or history."""
    active_technicians = User.objects.select_for_update().filter(
        role=User.Role.TECHNICIAN,
        is_active=True,
    ).order_by('pk')

    locked_ids = list(active_technicians.values_list('pk', flat=True))

    target = User.objects.filter(
        pk=user_id,
        role=User.Role.TECHNICIAN,
    ).first()

    if target is None:
        raise TechnicianAccountRuleError(
            'detail',
            'Technician account not found.',
            status=404,
        )

    if not target.is_active:
        return target

    # Protect the final active Technician before checking self-deactivation.
    if len(locked_ids) <= 1:
        raise TechnicianAccountRuleError(
            'detail',
            'The last active technician account cannot be deactivated.',
        )

    if target.pk == actor_id:
        raise TechnicianAccountRuleError(
            'detail',
            'You cannot deactivate your own Technician account.',
        )

    target.is_active = False
    target.save(update_fields=('is_active',))
    return target


@transaction.atomic
def restore_technician_account(*, user_id):
    """Reactivate an existing Technician account without changing its history."""
    target = User.objects.select_for_update().filter(
        pk=user_id,
        role=User.Role.TECHNICIAN,
    ).first()

    if target is None:
        raise TechnicianAccountRuleError(
            'detail',
            'Technician account not found.',
            status=404,
        )

    if not target.is_active:
        target.is_active = True
        target.save(update_fields=('is_active',))
    return target
