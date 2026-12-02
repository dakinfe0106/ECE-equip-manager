import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from .models import User


@pytest.mark.django_db
def test_custom_user_model_is_active():
    user = get_user_model().objects.create_user(role='TECHNICIAN', username='tech', password='pw-for-tests')

    assert get_user_model() is User
    assert user.check_password('pw-for-tests')


@pytest.fixture
def account():
    return get_user_model().objects.create_user(
        role='TECHNICIAN',
        username='shoptech', password=' synthetic password ',
        first_name='Test', last_name='Technician', email='shoptech@example.test',
    )


def csrf_headers(client):
    response = client.get('/api/auth/csrf/')
    assert response.status_code == 200
    assert 'csrftoken' in response.cookies
    assert 'no-store' in response['Cache-Control']
    return {'HTTP_X_CSRFTOKEN': response.data['csrfToken']}


def sign_in(client):
    return client.post(
        '/api/auth/login/',
        {'username': ' shoptech ', 'password': ' synthetic password '},
        format='json', **csrf_headers(client),
    )


@pytest.mark.django_db
def test_login_restores_user_and_rotates_session_and_csrf(account):
    client = APIClient(enforce_csrf_checks=True)
    headers = csrf_headers(client)
    old_token = client.cookies['csrftoken'].value
    session = client.session
    session['pre_login'] = 'synthetic'
    session.save()
    old_session = session.session_key
    response = client.post(
        '/api/auth/login/',
        {'username': ' shoptech ', 'password': ' synthetic password '},
        format='json', **headers,
    )
    expected = {
        'id': account.pk, 'username': 'shoptech',
        'first_name': 'Test', 'last_name': 'Technician',
        'email': 'shoptech@example.test',
        'role': 'TECHNICIAN', 'role_label': 'Technician',
    }
    assert response.status_code == 200
    assert response.data == expected
    assert 'no-store' in response['Cache-Control']
    assert client.cookies['csrftoken'].value != old_token
    assert client.session.session_key != old_session
    assert client.get('/api/auth/me/').data == expected
    assert client.get('/api/assets/').status_code == 200


@pytest.mark.django_db
@pytest.mark.parametrize('payload', [
    {}, {'username': 'shoptech'}, {'password': 'synthetic'},
    {'username': '', 'password': ''},
    {'username': 'shoptech', 'password': 'wrong'},
    {'username': 'missing', 'password': 'wrong'},
    {'username': 'shoptech', 'password': 'synthetic password'},
])
def test_login_rejects_invalid_input_without_creating_session(account, payload):
    client = APIClient(enforce_csrf_checks=True)
    response = client.post('/api/auth/login/', payload, format='json', **csrf_headers(client))
    assert response.status_code == 400
    assert client.get('/api/auth/me/').status_code == 403


@pytest.mark.django_db
def test_inactive_account_has_same_error_as_invalid_credentials(account):
    client = APIClient(enforce_csrf_checks=True)
    account.is_active = False
    account.save(update_fields=['is_active'])
    response = sign_in(client)
    assert response.status_code == 400
    assert response.data == {'non_field_errors': ['Incorrect username or password.']}
    assert client.get('/api/auth/me/').status_code == 403


@pytest.mark.django_db
@pytest.mark.parametrize('path', ['/api/auth/login/', '/api/auth/logout/'])
def test_anonymous_posts_require_csrf(account, path):
    client = APIClient(enforce_csrf_checks=True)
    payload = {'username': 'shoptech', 'password': ' synthetic password '}
    assert client.post(path, payload, format='json').status_code == 403
    csrf_headers(client)
    assert client.post(path, payload, format='json', HTTP_X_CSRFTOKEN='x' * 32).status_code == 403
    assert client.get('/api/auth/me/').status_code == 403


@pytest.mark.django_db
def test_logout_requires_csrf_and_ends_session(account):
    client = APIClient(enforce_csrf_checks=True)
    assert sign_in(client).status_code == 200
    assert client.post('/api/auth/logout/').status_code == 403
    assert client.get('/api/auth/me/').status_code == 200
    assert client.post('/api/auth/logout/', **csrf_headers(client)).status_code == 204
    assert client.get('/api/auth/me/').status_code == 403
    assert client.get('/api/assets/').status_code == 403
    assert client.post('/api/auth/logout/', **csrf_headers(client)).status_code == 204


@pytest.mark.django_db
def test_deactivation_revokes_existing_session(account):
    client = APIClient(enforce_csrf_checks=True)
    assert sign_in(client).status_code == 200
    account.is_active = False
    account.save(update_fields=['is_active'])
    assert client.get('/api/auth/me/').status_code == 403
    assert client.get('/api/assets/').status_code == 403


@pytest.mark.django_db
def test_login_rejects_untrusted_origin(account):
    client = APIClient(enforce_csrf_checks=True)
    response = client.post(
        '/api/auth/login/', {'username': 'shoptech', 'password': ' synthetic password '},
        format='json', HTTP_ORIGIN='https://untrusted.invalid', **csrf_headers(client),
    )
    assert response.status_code == 403


@pytest.mark.django_db
def test_login_from_configured_frontend_origin(account, settings):
    settings.CSRF_TRUSTED_ORIGINS = ['http://localhost:5173']
    client = APIClient(enforce_csrf_checks=True)
    response = client.post(
        '/api/auth/login/', {'username': 'shoptech', 'password': ' synthetic password '},
        format='json', HTTP_ORIGIN='http://localhost:5173', **csrf_headers(client),
    )
    assert response.status_code == 200


@pytest.mark.django_db
@pytest.mark.parametrize('role', User.Role.values)
def test_auth_response_includes_assigned_role(account, role):
    account.role = role
    account.save(update_fields=['role'])
    client = APIClient(enforce_csrf_checks=True)
    response = sign_in(client)
    assert response.status_code == 200
    assert response.data['role'] == role
    assert response.data['role_label'] == User.Role(role).label
    assert client.get('/api/auth/me/').data == response.data


@pytest.mark.django_db
@pytest.mark.parametrize('role', ['', 'ADMIN', 'technician', None])
def test_database_rejects_missing_or_invalid_role(role):
    from django.db import IntegrityError, transaction

    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.create_user(username='invalid-role', role=role)


@pytest.mark.django_db
def test_creating_user_requires_explicit_role():
    from django.db import IntegrityError, transaction

    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.create_user(username='missing-role')


@pytest.mark.django_db
def test_role_does_not_grant_django_administration():
    user = User.objects.create_user(username='app-admin', role=User.Role.ADMINISTRATOR)
    assert not user.is_staff
    assert not user.is_superuser


@pytest.mark.django_db
def test_admin_forms_require_role_and_save_selection():
    from django.contrib import admin
    from django.test import RequestFactory

    from .admin import EquipmentUserAdmin

    request = RequestFactory().get('/admin/users/user/add/')
    request.user = User.objects.create_superuser(
        username='super-admin', password='synthetic password', role=User.Role.ADMINISTRATOR,
    )
    model_admin = EquipmentUserAdmin(User, admin.site)
    form_class = model_admin.get_form(request, obj=None)
    data = {
        'username': 'new-faculty', 'password1': 'synthetic-strong-password-726',
        'password2': 'synthetic-strong-password-726', 'usable_password': 'true',
    }
    missing_role = form_class(data=data)
    assert not missing_role.is_valid()
    assert 'role' in missing_role.errors
    form = form_class(data={**data, 'role': User.Role.FACULTY})
    assert form.is_valid(), form.errors
    user = form.save()
    assert user.role == User.Role.FACULTY
    assert not user.is_staff
    assert not user.is_superuser
    change_form = model_admin.get_form(request, obj=user)
    assert 'role' in change_form.base_fields


@pytest.mark.django_db
def test_profile_is_technician_only_and_only_updates_editable_fields(account):
    client = APIClient()
    client.force_authenticate(account)
    response = client.patch('/api/auth/profile/', {
        'first_name': 'Updated', 'email': 'updated@example.test', 'username': 'changed',
        'role': User.Role.ADMINISTRATOR,
    }, format='json')
    assert response.status_code == 200
    account.refresh_from_db()
    assert account.first_name == 'Updated'
    assert account.email == 'updated@example.test'
    assert account.username == 'shoptech'
    assert account.role == User.Role.TECHNICIAN

    faculty = User.objects.create_user(username='faculty', role=User.Role.FACULTY)
    client.force_authenticate(faculty)
    assert client.get('/api/auth/profile/').status_code == 403


@pytest.mark.django_db
def test_password_change_checks_current_password_and_keeps_session(account):
    client = APIClient()
    client.force_authenticate(account)
    bad = client.post('/api/auth/password/change/', {
        'current_password': 'wrong', 'new_password': 'Different-strong-password-42',
        'confirm_password': 'Different-strong-password-42',
    }, format='json')
    assert bad.status_code == 400
    good = client.post('/api/auth/password/change/', {
        'current_password': ' synthetic password ', 'new_password': 'Different-strong-password-42',
        'confirm_password': 'Different-strong-password-42',
    }, format='json')
    assert good.status_code == 200
    account.refresh_from_db()
    assert account.check_password('Different-strong-password-42')


@pytest.mark.django_db
def test_login_locks_after_five_failures_then_clears_after_success(account):
    from .models import LoginFailureWindow

    client = APIClient()
    for _ in range(5):
        response = client.post('/api/auth/login/', {
            'username': 'shoptech', 'password': 'wrong-password',
        }, format='json')
        assert response.status_code == 400
    assert LoginFailureWindow.objects.get().failed_attempts == 5
    assert LoginFailureWindow.objects.get().locked_until is not None
    assert client.post('/api/auth/login/', {
        'username': 'shoptech', 'password': ' synthetic password ',
    }, format='json').status_code == 400


@pytest.mark.django_db
def test_successful_login_clears_failure_window(account):
    from .models import LoginFailureWindow

    client = APIClient()
    client.post('/api/auth/login/', {'username': 'shoptech', 'password': 'wrong'}, format='json')
    assert LoginFailureWindow.objects.exists()
    assert client.post('/api/auth/login/', {
        'username': 'shoptech', 'password': ' synthetic password ',
    }, format='json').status_code == 200
    assert not LoginFailureWindow.objects.exists()


@pytest.mark.django_db
def test_password_reset_email_is_generic_and_link_is_one_time(account, settings, mailoutbox):
    from django.contrib.auth.tokens import default_token_generator
    from django.utils.encoding import force_bytes
    from django.utils.http import urlsafe_base64_encode

    settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'
    settings.FRONTEND_BASE_URL = 'http://localhost:5173'
    client = APIClient(enforce_csrf_checks=False)
    known = client.post('/api/auth/password/reset/', {'email': account.email}, format='json')
    unknown = client.post('/api/auth/password/reset/', {'email': 'unknown@example.test'}, format='json')
    assert known.status_code == unknown.status_code == 202
    assert known.data == unknown.data
    assert len(mailoutbox) == 1
    assert mailoutbox[0].to == [account.email]
    assert 'http://localhost:5173/reset-password?uid=' in mailoutbox[0].body
    uid = urlsafe_base64_encode(force_bytes(account.pk))
    token = default_token_generator.make_token(account)
    reset = client.post('/api/auth/password/reset/confirm/', {
        'uid': uid, 'token': token, 'new_password': 'Another-strong-password-49',
        'confirm_password': 'Another-strong-password-49',
    }, format='json')
    assert reset.status_code == 200
    account.refresh_from_db()
    assert account.check_password('Another-strong-password-49')
    replay = client.post('/api/auth/password/reset/confirm/', {
        'uid': uid, 'token': token, 'new_password': 'Yet-another-strong-password-50',
        'confirm_password': 'Yet-another-strong-password-50',
    }, format='json')
    assert replay.status_code == 400


@pytest.mark.django_db
def test_technician_accounts_list_and_create_are_technician_only(account):
    client = APIClient()
    faculty = User.objects.create_user(username='faculty-user', role=User.Role.FACULTY)
    administrator = User.objects.create_user(username='administrator-user', role=User.Role.ADMINISTRATOR)

    client.force_authenticate(faculty)
    assert client.get('/api/technicians/').status_code == 403
    assert client.post('/api/technicians/', {}, format='json').status_code == 403

    client.force_authenticate(administrator)
    assert client.get('/api/technicians/').status_code == 403
    assert client.post('/api/technicians/', {}, format='json').status_code == 403

    client.force_authenticate(account)
    listed = client.get('/api/technicians/')
    assert listed.status_code == 200
    assert [item['username'] for item in listed.data] == ['shoptech']

    response = client.post('/api/technicians/', {
        'username': 'new-tech',
        'first_name': 'New',
        'last_name': 'Technician',
        'email': 'new-tech@example.test',
        'password': 'A-strong-test-password-726!',
        'confirm_password': 'A-strong-test-password-726!',
    }, format='json')
    assert response.status_code == 201
    created = User.objects.get(username='new-tech')
    assert created.role == User.Role.TECHNICIAN
    assert created.is_active
    assert not created.is_staff
    assert not created.is_superuser
    assert created.check_password('A-strong-test-password-726!')
    assert response.data['is_active'] is True


@pytest.mark.django_db
def test_technician_account_creation_validates_required_fields_password_and_duplicate_username(account):
    client = APIClient()
    client.force_authenticate(account)
    base = {
        'username': 'new-tech', 'first_name': 'New', 'email': 'new@example.test',
        'password': 'A-strong-test-password-726!',
        'confirm_password': 'A-strong-test-password-726!',
    }
    missing = client.post('/api/technicians/', {**base, 'first_name': ''}, format='json')
    assert missing.status_code == 400
    assert 'first_name' in missing.data
    mismatch = client.post('/api/technicians/', {**base, 'confirm_password': 'different'}, format='json')
    assert mismatch.status_code == 400
    assert 'confirm_password' in mismatch.data
    duplicate = client.post('/api/technicians/', {**base, 'username': 'SHOPTECH'}, format='json')
    assert duplicate.status_code == 400
    assert 'username' in duplicate.data


@pytest.mark.django_db
def test_deactivating_technician_preserves_account_and_prevents_last_active_deactivation(account):
    client = APIClient()
    client.force_authenticate(account)
    last_active = client.post(f'/api/technicians/{account.pk}/deactivate/')
    assert last_active.status_code == 400
    assert 'last active technician' in last_active.data['detail'][0].lower()
    account.refresh_from_db()
    assert account.is_active

    second = User.objects.create_user(
        username='second-tech', password='synthetic-password', role=User.Role.TECHNICIAN,
    )
    self_deactivation = client.post(f'/api/technicians/{account.pk}/deactivate/')
    assert self_deactivation.status_code == 400
    assert 'own technician account' in self_deactivation.data['detail'][0].lower()
    response = client.post(f'/api/technicians/{second.pk}/deactivate/')
    assert response.status_code == 200
    second.refresh_from_db()
    assert not second.is_active
    assert User.objects.filter(pk=second.pk).exists()
    assert response.data['is_active'] is False
    assert client.post('/api/auth/login/', {
        'username': 'second-tech', 'password': 'synthetic-password',
    }, format='json').status_code == 400


@pytest.mark.django_db
def test_technician_deactivation_rejects_non_technician_target(account):
    faculty = User.objects.create_user(username='faculty-target', role=User.Role.FACULTY)
    client = APIClient()
    client.force_authenticate(account)
    response = client.post(f'/api/technicians/{faculty.pk}/deactivate/')
    assert response.status_code == 404
    faculty.refresh_from_db()
    assert faculty.is_active


@pytest.mark.django_db
def test_initial_technician_command_creates_one_time_account(monkeypatch):
    from django.core.management import call_command

    answers = iter(['initial-tech', 'Initial', 'Technician', 'initial@example.test'])
    monkeypatch.setattr('builtins.input', lambda _prompt='': next(answers))
    passwords = iter(['A-strong-test-password-726!', 'A-strong-test-password-726!'])
    monkeypatch.setattr('users.management.commands.create_initial_technician.getpass', lambda _prompt='': next(passwords))

    call_command('create_initial_technician')
    initial = User.objects.get(username='initial-tech')
    assert initial.role == User.Role.TECHNICIAN
    assert initial.is_active
    assert initial.check_password('A-strong-test-password-726!')

    with pytest.raises(Exception, match='one-time only'):
        call_command('create_initial_technician')
