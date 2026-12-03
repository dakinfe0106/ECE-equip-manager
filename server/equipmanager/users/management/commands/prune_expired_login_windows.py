from django.core.management.base import BaseCommand
from django.db.models import Q
from django.utils import timezone

from users.models import LoginFailureWindow
from users.services import FAILED_LOGIN_WINDOW


class Command(BaseCommand):
    help = 'Remove expired, hashed failed-login tracking windows.'

    def handle(self, *args, **options):
        now = timezone.now()
        cutoff = now - FAILED_LOGIN_WINDOW
        removed, _ = LoginFailureWindow.objects.filter(
            window_started_at__lt=cutoff,
        ).filter(
            Q(locked_until__isnull=True) | Q(locked_until__lte=now),
        ).delete()
        self.stdout.write(f'Removed {removed} expired login window record(s).')
