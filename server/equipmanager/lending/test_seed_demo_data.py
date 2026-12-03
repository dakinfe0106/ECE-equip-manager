from datetime import timedelta
from itertools import pairwise

import pytest
from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.utils import timezone

from inventory.models import Asset, Category, EquipmentType
from lending.models import Borrower, DamageFlag, Loan
from lending.services import damage_flag_summary
from maintenance.models import MaintenanceRecord

pytestmark = pytest.mark.django_db


@pytest.fixture
def seeded():
    call_command('seed_demo_data')


def open_loan_asset_ids():
    return set(
        Loan.objects.filter(actual_return_date__isnull=True)
        .values_list('asset_id', flat=True)
    )


def open_maintenance_asset_ids():
    return set(
        MaintenanceRecord.objects.filter(end_date__isnull=True)
        .values_list('asset_id', flat=True)
    )


def test_creates_labelled_demo_inventory_and_borrowers(seeded):
    assert Asset.objects.count() == 100
    assert Borrower.objects.count() == 40
    assert not Asset.objects.exclude(asset_identifier__startswith='DEMO-').exists()
    assert not Borrower.objects.exclude(unb_id__startswith='DEMO-').exists()
    assert Category.objects.count() == 6
    assert EquipmentType.objects.count() == 16


def test_asset_status_matches_open_loans_and_maintenance(seeded):
    on_loan = set(
        Asset.objects.filter(status=Asset.Status.ON_LOAN)
        .values_list('asset_id', flat=True)
    )
    under_maintenance = set(
        Asset.objects.filter(status=Asset.Status.UNDER_MAINTENANCE)
        .values_list('asset_id', flat=True)
    )

    assert on_loan == open_loan_asset_ids()
    assert under_maintenance == open_maintenance_asset_ids()
    assert len(on_loan) == 12
    assert len(under_maintenance) == 4
    assert Asset.objects.filter(status=Asset.Status.RETIRED).count() == 3


def test_history_is_in_the_past_and_never_overlaps(seeded):
    today = timezone.localdate()
    assert not Loan.objects.filter(checkout_date__gt=today).exists()
    assert not Loan.objects.filter(actual_return_date__gt=today).exists()
    assert not MaintenanceRecord.objects.filter(start_date__gt=today).exists()
    assert not MaintenanceRecord.objects.filter(end_date__gt=today).exists()

    for asset in Asset.objects.all():
        periods = sorted(
            [
                (loan.checkout_date, loan.actual_return_date or today)
                for loan in Loan.objects.filter(asset=asset)
            ]
            + [
                (record.start_date, record.end_date or today)
                for record in MaintenanceRecord.objects.filter(asset=asset)
            ]
        )
        for (_, previous_end), (next_start, _) in pairwise(periods):
            # A repair may start on the day a damaged loan is returned.
            assert next_start >= previous_end, asset.asset_identifier


def test_includes_overdue_loans_and_months_of_history(seeded):
    today = timezone.localdate()
    overdue = Loan.objects.filter(
        actual_return_date__isnull=True, expected_return_date__lt=today
    )

    assert overdue.count() == 3
    assert Loan.objects.filter(actual_return_date__isnull=False).count() > 200
    assert Loan.objects.filter(checkout_date__lt=today - timedelta(days=120)).exists()


def test_damage_flags_cover_each_warning_level(seeded):
    levels = {
        damage_flag_summary(borrower=borrower)['warning_level']
        for borrower in Borrower.objects.filter(damage_flags__isnull=False).distinct()
    }

    assert levels == {'no_warning', 'first_warning', 'final_warning', 'ineligible'}
    for flag in DamageFlag.objects.all():
        assert Loan.objects.filter(
            borrower=flag.borrower,
            asset=flag.asset,
            actual_return_date=flag.incident_date,
        ).exists()


def test_ineligible_borrower_has_no_open_loan(seeded):
    for borrower in Borrower.objects.all():
        summary = damage_flag_summary(borrower=borrower)
        if summary['warning_level'] == 'ineligible':
            assert not Loan.objects.filter(
                borrower=borrower, actual_return_date__isnull=True
            ).exists()


def test_demo_technician_cannot_sign_in(seeded):
    technician = get_user_model().objects.get(username='demo.technician')

    assert technician.role == 'TECHNICIAN'
    assert not technician.has_usable_password()


def test_refuses_to_run_on_a_database_with_data():
    Category.objects.create(name='Real Category')

    with pytest.raises(CommandError, match='already contains'):
        call_command('seed_demo_data')

    assert Asset.objects.count() == 0
    assert Borrower.objects.count() == 0
    assert not get_user_model().objects.filter(username='demo.technician').exists()


def test_refuses_to_run_twice(seeded):
    with pytest.raises(CommandError, match='already contains'):
        call_command('seed_demo_data')

    assert Asset.objects.count() == 100
