from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from users.models import User


class Command(BaseCommand):
    help = 'Create the first active EMS Technician account during deployment.'

    def handle(self, *args, **options):
        if User.objects.filter(role=User.Role.TECHNICIAN, is_active=True).exists():
            raise CommandError('An active Technician already exists; initial setup is one-time only.')

        username = input('Username: ').strip()
        first_name = input('First name: ').strip()
        last_name = input('Last name (optional): ').strip()
        email = input('Email address: ').strip()
        if not username or not first_name or not email:
            raise CommandError('Username, first name, and email are required.')
        if User.objects.filter(username__iexact=username).exists():
            raise CommandError('That username is already in use.')

        password = getpass('Password: ')
        confirmation = getpass('Confirm password: ')
        if password != confirmation:
            raise CommandError('Passwords do not match.')
        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError('; '.join(exc.messages)) from exc

        User.objects.create_user(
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
        self.stdout.write(self.style.SUCCESS(f'Initial Technician account "{username}" created.'))
