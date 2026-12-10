from typing import ClassVar

from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    class Role(models.TextChoices):
        TECHNICIAN = 'TECHNICIAN', 'Technician'
        FACULTY = 'FACULTY', 'Faculty'
        ADMINISTRATOR = 'ADMINISTRATOR', 'Administrator'

    role = models.CharField(max_length=20, choices=Role.choices)

    # The createsuperuser command must also ask for an explicit application role.
    REQUIRED_FIELDS: ClassVar[list[str]] = [*AbstractUser.REQUIRED_FIELDS, 'role']

    class Meta(AbstractUser.Meta):
        constraints = (
            models.CheckConstraint(
                condition=models.Q(role__in=['TECHNICIAN', 'FACULTY', 'ADMINISTRATOR']),
                name='users_user_role_valid',
            ),
        )


class LoginFailureWindow(models.Model):
    """Short-lived, privacy-preserving failed-login state keyed by username and IP."""

    key = models.CharField(max_length=64, primary_key=True)
    failed_attempts = models.PositiveSmallIntegerField(default=0)
    window_started_at = models.DateTimeField()
    locked_until = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = (models.Index(fields=('updated_at',), name='users_login_window_updated'),)


class TechnicianSetupState(models.Model):
    """Persistent one-time technician initialization state."""

    id = models.PositiveSmallIntegerField(
        primary_key=True, default=1, editable=False
    )
    initialized = models.BooleanField(default=False)

    class Meta:
        constraints = (
            models.CheckConstraint(
                condition=models.Q(id=1),
                name='users_technician_setup_singleton',
            ),
        )
