import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor


@pytest.mark.django_db(transaction=True)
def test_role_migration_assigns_administrator_to_existing_users():
    old_target = [('users', '0001_initial')]
    new_target = [('users', '0002_user_role_user_users_user_role_valid')]
    executor = MigrationExecutor(connection)
    try:
        executor.migrate(old_target)
        old_user = executor.loader.project_state(old_target).apps.get_model('users', 'User')
        old_user.objects.create(username='existing-admin', is_staff=True, is_superuser=True)
        old_user.objects.create(username='existing-account')
        executor = MigrationExecutor(connection)
        executor.migrate(new_target)
        user_model = executor.loader.project_state(new_target).apps.get_model('users', 'User')
        assert list(user_model.objects.values_list('role', flat=True)) == [
            'ADMINISTRATOR', 'ADMINISTRATOR',
        ]
        ordinary = user_model.objects.get(username='existing-account')
        assert not ordinary.is_staff
        assert not ordinary.is_superuser
        assert not user_model._meta.get_field('role').has_default()
    finally:
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())



@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize('existing_role', [None, 'TECHNICIAN', 'ADMINISTRATOR'])
def test_technician_setup_migration(existing_role):
    old_target = [('users', '0003_loginfailurewindow')]
    new_target = [('users', '0004_techniciansetupstate')]

    executor = MigrationExecutor(connection)

    try:
        executor.migrate(old_target)
        apps = executor.loader.project_state(old_target).apps
        User = apps.get_model('users', 'User')

        if existing_role:
            User.objects.create(
                username='existing-account',
                role=existing_role,
                is_active=False,
            )

        executor = MigrationExecutor(connection)
        executor.migrate(new_target)

        apps = executor.loader.project_state(new_target).apps
        SetupState = apps.get_model('users', 'TechnicianSetupState')

        assert SetupState.objects.count() == 1
        assert SetupState.objects.get(pk=1).initialized == (
            existing_role == 'TECHNICIAN'
        )

    finally:
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
