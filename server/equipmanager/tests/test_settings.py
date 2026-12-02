import json
import os
import subprocess
import sys
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent.parent

SETTINGS_NAMES = [
    'ALLOWED_HOSTS',
    'SECURE_PROXY_SSL_HEADER',
    'SESSION_COOKIE_SECURE',
    'CSRF_COOKIE_SECURE',
    'SESSION_COOKIE_SAMESITE',
    'CSRF_COOKIE_SAMESITE',
]


def load_settings(**env_overrides):
    """Load Django settings in a fresh process with the given environment.

    The developer's local .env file is not loaded, so only the environment
    given here affects the result.
    """
    env = {
        key: value
        for key, value in os.environ.items()
        if key not in {'DJANGO_ALLOWED_HOSTS', 'DJANGO_HTTPS_DEPLOYMENT'}
    }
    env.setdefault('DJANGO_SECRET_KEY', 'test-secret-key')
    env.update(env_overrides)
    script = (
        'import json, os\n'
        'import dotenv\n'
        'dotenv.load_dotenv = lambda *args, **kwargs: False\n'
        "os.environ['DJANGO_SETTINGS_MODULE'] = 'equipmanager.settings'\n"
        'from django.conf import settings\n'
        f'names = {SETTINGS_NAMES!r}\n'
        'print(json.dumps({name: getattr(settings, name) for name in names}))\n'
    )
    result = subprocess.run(
        [sys.executable, '-c', script],
        cwd=PROJECT_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout.strip().splitlines()[-1])


def test_allowed_hosts_default_to_local_development_hosts():
    loaded = load_settings()

    assert loaded['ALLOWED_HOSTS'] == ['localhost', '127.0.0.1', '[::1]']


def test_allowed_hosts_are_read_from_comma_separated_environment():
    loaded = load_settings(
        DJANGO_ALLOWED_HOSTS=' api.example.test , other.example.test,, '
    )

    assert loaded['ALLOWED_HOSTS'] == ['api.example.test', 'other.example.test']


def test_cookies_keep_django_defaults_without_https_deployment():
    loaded = load_settings(DJANGO_HTTPS_DEPLOYMENT='False')

    assert loaded['SECURE_PROXY_SSL_HEADER'] is None
    assert loaded['SESSION_COOKIE_SECURE'] is False
    assert loaded['CSRF_COOKIE_SECURE'] is False
    assert loaded['SESSION_COOKIE_SAMESITE'] == 'Lax'
    assert loaded['CSRF_COOKIE_SAMESITE'] == 'Lax'


def test_https_deployment_enables_secure_cross_site_cookies():
    loaded = load_settings(DJANGO_HTTPS_DEPLOYMENT='True')

    assert loaded['SECURE_PROXY_SSL_HEADER'] == ['HTTP_X_FORWARDED_PROTO', 'https']
    assert loaded['SESSION_COOKIE_SECURE'] is True
    assert loaded['CSRF_COOKIE_SECURE'] is True
    assert loaded['SESSION_COOKIE_SAMESITE'] == 'None'
    assert loaded['CSRF_COOKIE_SAMESITE'] == 'None'
