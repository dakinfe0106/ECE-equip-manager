from django.db import migrations, models


def seed_setup_state(apps, schema_editor):
    User = apps.get_model('users', 'User')
    SetupState = apps.get_model('users', 'TechnicianSetupState')
    alias = schema_editor.connection.alias

    SetupState.objects.using(alias).create(
        id=1,
        initialized=User.objects.using(alias).filter(
            role='TECHNICIAN'
        ).exists(),
    )


class Migration(migrations.Migration):
    dependencies = [
        ('users', '0003_loginfailurewindow'),
    ]

    operations = [
        migrations.CreateModel(
            name='TechnicianSetupState',
            fields=[
                (
                    'id',
                    models.PositiveSmallIntegerField(
                        default=1,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ('initialized', models.BooleanField(default=False)),
            ],
            options={
                'constraints': (
                    models.CheckConstraint(
                        condition=models.Q(id=1),
                        name='users_technician_setup_singleton',
                    ),
                ),
            },
        ),
        migrations.RunPython(
            seed_setup_state,
            migrations.RunPython.noop,
        ),
    ]
