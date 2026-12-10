from django.http import JsonResponse


class TechnicianOnlyEMSAccessMiddleware:
    """Restrict protected EMS APIs to active Technician sessions."""

    public_api_paths = frozenset({
        '/api/auth/csrf/',
        '/api/auth/login/',
        '/api/auth/logout/',
        '/api/auth/password/reset/',
        '/api/auth/password/reset/confirm/',
        '/api/health/',
    })

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path_info.startswith('/api/') and request.path_info not in self.public_api_paths:
            user = request.user
            if user.is_authenticated and (
                not user.is_active or getattr(user, 'role', None) != 'TECHNICIAN'
            ):
                return JsonResponse(
                    {'detail': 'Only active Technicians may access the EMS.'},
                    status=403,
                )
        return self.get_response(request)
