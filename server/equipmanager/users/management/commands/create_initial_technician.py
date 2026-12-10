from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError, transaction

from users.models import TechnicianSetupState, User


class Command(BaseCommand):
    help = 'Create the first active EMS Technician account during deployment.'

    def check_setup(self, state):
        if state.initialized or User.objects.filter(
            role=User.Role.TECHNICIAN
        ).exists():
            raise CommandError(
                'A Technician account already exists or setup was completed; '
                'initial setup is one-time only.'
            )

    def handle(self, *args, **options):
        try:
            state = TechnicianSetupState.objects.get(pk=1)
        except TechnicianSetupState.DoesNotExist as exc:
            raise CommandError(
                'Setup state is missing. Contact an authorized deployment operator.'
            ) from exc

        self.check_setup(state)

        try:
            username = input('Username: ').strip()
            first_name = input('First name: ').strip()
            last_name = input('Last name (optional): ').strip()
            email = input('Email address: ').strip()

            if not username or not first_name or not email:
                raise CommandError(
                    'Username, first name, and email are required.'
                )

            username = User.normalize_username(username)

            if User.objects.filter(username__iexact=username).exists():
                raise CommandError('That username is already in use.')

            user = User(
                username=username,
                first_name=first_name,
                last_name=last_name,
                email=User.objects.normalize_email(email),
                role=User.Role.TECHNICIAN,
                is_active=True,
                is_staff=False,
                is_superuser=False,
            )

            user.set_unusable_password()
            user.full_clean()

            password = getpass('Password: ')
            confirmation = getpass('Confirm password: ')

            if password != confirmation:
                raise CommandError('Passwords do not match.')

            if not password:
                raise CommandError('Password is required.')

            validate_password(password, user=user)

        except ValidationError as exc:
            raise CommandError('; '.join(exc.messages)) from exc
        except (EOFError, KeyboardInterrupt) as exc:
            raise CommandError('Initial setup cancelled.') from exc

        try:
            with transaction.atomic():
                state = TechnicianSetupState.objects.select_for_update().get(
                    pk=1
                )

                self.check_setup(state)

                if User.objects.filter(username__iexact=username).exists():
                    raise CommandError('That username is already in use.')

                user.set_password(password)
                user.save(force_insert=True)

                state.initialized = True
                state.save(update_fields=['initialized'])

        except TechnicianSetupState.DoesNotExist as exc:
            raise CommandError('Setup state is missing.') from exc
        except IntegrityError as exc:
            raise CommandError(
                'Account creation failed. No initialization changes were saved.'
            ) from exc

        self.stdout.write(
            self.style.SUCCESS(
                f'Initial Technician account "{username}" created.'
            )
        )
