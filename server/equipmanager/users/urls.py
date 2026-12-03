from django.urls import path

from . import views

urlpatterns = [
    path('technicians/', views.TechnicianAccounts.as_view(), name='technician-accounts'),
    path('technicians/<int:user_id>/', views.UpdateTechnicianAccount.as_view(), name='technician-account-update'),
    path('technicians/<int:user_id>/deactivate/', views.DeactivateTechnicianAccount.as_view(), name='technician-account-deactivate'),
    path('technicians/<int:user_id>/restore/', views.RestoreTechnicianAccount.as_view(), name='technician-account-restore'),
    path('auth/csrf/', views.CsrfToken.as_view(), name='auth-csrf'),
    path('auth/login/', views.Login.as_view(), name='auth-login'),
    path('auth/logout/', views.Logout.as_view(), name='auth-logout'),
    path('auth/me/', views.CurrentUser.as_view(), name='auth-me'),
    path('auth/profile/', views.TechnicianProfile.as_view(), name='auth-profile'),
    path('auth/password/change/', views.ChangePassword.as_view(), name='auth-password-change'),
    path('auth/password/reset/', views.PasswordResetRequest.as_view(), name='auth-password-reset-request'),
    path('auth/password/reset/confirm/', views.PasswordResetConfirm.as_view(), name='auth-password-reset-confirm'),
]
