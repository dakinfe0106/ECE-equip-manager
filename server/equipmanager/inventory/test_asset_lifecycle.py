from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Barrier

import pytest
from django.contrib.auth import get_user_model
from django.db import close_old_connections
from rest_framework.test import APIClient

from lending.models import (
    AnnualBorrowerRoster,
    AnnualBorrowerRosterEntry,
    Borrower,
    Loan,
)
from maintenance.models import MaintenanceRecord

from .models import Asset, Category, EquipmentType
from .services import (
    ASSET_IN_MAINTENANCE,
    ASSET_ON_LOAN,
    NOT_AVAILABLE,
    NOT_RETIRED,
    AssetLifecycleRuleError,
    reactivate_asset,
    retire_asset,
)


@pytest.fixture
def equipment_type(db):
    category = Category.objects.create(name="Test Equipment")
    return EquipmentType.objects.create(category=category, name="Oscilloscope")


@pytest.fixture
def asset(equipment_type):
    return Asset.objects.create(
        type=equipment_type,
        asset_identifier="LIFE-001",
        name="Rigol DS1054Z",
    )


@pytest.fixture
def borrower(db):
    return Borrower.objects.create(first_name="Sample", unb_id="S0000001")


@pytest.fixture
def technician(db):
    return get_user_model().objects.create_user(
        username="lifecycle-tech", password="test-password", role="TECHNICIAN"
    )


def set_status(asset, status):
    asset.status = status
    asset.save(update_fields=("status",))


def open_loan(asset, borrower):
    return Loan.objects.create(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2026, 11, 1),
        expected_return_date=date(2026, 11, 20),
    )


def open_maintenance(asset, technician):
    return MaintenanceRecord.objects.create(
        asset=asset,
        technician=technician,
        maintenance_type=MaintenanceRecord.MaintenanceType.REPAIR,
        priority=MaintenanceRecord.Priority.HIGH,
        start_date=date(2026, 11, 1),
    )


def rule_error(func, asset):
    with pytest.raises(AssetLifecycleRuleError) as excinfo:
        func(asset_id=asset.pk)
    return excinfo.value.detail


def test_retire_available_asset_sets_retired(asset):
    retired = retire_asset(asset_id=asset.pk)

    assert retired.status == Asset.Status.RETIRED
    asset.refresh_from_db()
    assert asset.status == Asset.Status.RETIRED


def test_retire_rejects_active_loan(asset, borrower):
    open_loan(asset, borrower)
    set_status(asset, Asset.Status.ON_LOAN)

    assert rule_error(retire_asset, asset) == {"status": ASSET_ON_LOAN}
    asset.refresh_from_db()
    assert asset.status == Asset.Status.ON_LOAN


def test_retire_rejects_open_loan_even_if_asset_is_available(asset, borrower):
    open_loan(asset, borrower)

    assert rule_error(retire_asset, asset) == {"status": ASSET_ON_LOAN}
    asset.refresh_from_db()
    assert asset.status == Asset.Status.AVAILABLE


def test_retire_rejects_maintenance_status_or_open_record(asset, technician):
    set_status(asset, Asset.Status.UNDER_MAINTENANCE)
    assert rule_error(retire_asset, asset) == {"status": ASSET_IN_MAINTENANCE}
    set_status(asset, Asset.Status.AVAILABLE)
    open_maintenance(asset, technician)

    assert rule_error(retire_asset, asset) == {"status": ASSET_IN_MAINTENANCE}
    asset.refresh_from_db()
    assert asset.status == Asset.Status.AVAILABLE


def test_retire_rejects_already_retired_asset(asset):
    set_status(asset, Asset.Status.RETIRED)

    assert rule_error(retire_asset, asset) == {"status": NOT_AVAILABLE}


def test_reactivate_retired_asset_sets_available(asset):
    set_status(asset, Asset.Status.RETIRED)

    reactivated = reactivate_asset(asset_id=asset.pk)

    assert reactivated.status == Asset.Status.AVAILABLE
    asset.refresh_from_db()
    assert asset.status == Asset.Status.AVAILABLE


@pytest.mark.parametrize(
    "status",
    (Asset.Status.AVAILABLE, Asset.Status.ON_LOAN, Asset.Status.UNDER_MAINTENANCE),
)
def test_reactivate_rejects_non_retired_asset(asset, status):
    set_status(asset, status)

    assert rule_error(reactivate_asset, asset) == {"status": NOT_RETIRED}
    asset.refresh_from_db()
    assert asset.status == status


@pytest.mark.parametrize("archived", ("asset", "type", "category"))
@pytest.mark.parametrize("service", (retire_asset, reactivate_asset))
def test_lifecycle_rejects_archived_records(asset, archived, service):
    set_status(
        asset,
        Asset.Status.RETIRED if service is reactivate_asset else Asset.Status.AVAILABLE,
    )
    record = {"asset": asset, "type": asset.type, "category": asset.type.category}[
        archived
    ]
    record.is_deleted = True
    record.save(update_fields=("is_deleted",))

    with pytest.raises(Asset.DoesNotExist):
        service(asset_id=asset.pk)


def test_lifecycle_changes_preserve_loan_and_maintenance_history(
    asset, borrower, technician
):
    loan = open_loan(asset, borrower)
    loan.actual_return_date = date(2026, 11, 5)
    loan.return_condition = Loan.ReturnCondition.INTACT
    loan.save()
    record = open_maintenance(asset, technician)
    record.end_date = date(2026, 11, 6)
    record.save()
    loan_before = Loan.objects.filter(pk=loan.pk).values().get()
    record_before = MaintenanceRecord.objects.filter(pk=record.pk).values().get()

    retire_asset(asset_id=asset.pk)
    reactivate_asset(asset_id=asset.pk)

    assert Loan.objects.filter(pk=loan.pk).values().get() == loan_before
    assert MaintenanceRecord.objects.filter(pk=record.pk).values().get() == record_before


def client_for(role):
    user = get_user_model().objects.create_user(
        username=f"lifecycle-{role.lower()}", password="test-password", role=role
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client, user


def retire_url(asset):
    return f"/api/assets/{asset.pk}/retire/"


def reactivate_url(asset):
    return f"/api/assets/{asset.pk}/reactivate/"


def test_technician_can_retire_and_reactivate(asset):
    client, _ = client_for("TECHNICIAN")

    retired = client.post(retire_url(asset))
    assert retired.status_code == 200
    assert retired.json()["status"] == "Retired"
    assert retired.json()["asset_identifier"] == "LIFE-001"

    reactivated = client.post(reactivate_url(asset))
    assert reactivated.status_code == 200
    assert reactivated.json()["status"] == "Available"


def test_administrator_can_retire_asset(asset):
    response = client_for("ADMINISTRATOR")[0].post(retire_url(asset))

    assert response.status_code == 200
    assert response.json()["status"] == "Retired"


def test_faculty_cannot_retire_or_reactivate_asset(asset):
    client = client_for("FACULTY")[0]

    assert client.post(retire_url(asset)).status_code == 403
    set_status(asset, Asset.Status.RETIRED)
    assert client.post(reactivate_url(asset)).status_code == 403
    asset.refresh_from_db()
    assert asset.status == Asset.Status.RETIRED


def test_anonymous_user_cannot_retire_asset(asset):
    assert APIClient().post(retire_url(asset)).status_code == 403
    asset.refresh_from_db()
    assert asset.status == Asset.Status.AVAILABLE


def test_retire_on_loan_returns_rule_message(asset, borrower):
    open_loan(asset, borrower)
    set_status(asset, Asset.Status.ON_LOAN)

    response = client_for("TECHNICIAN")[0].post(retire_url(asset))

    assert response.status_code == 400
    assert response.json() == {"status": [ASSET_ON_LOAN]}


def test_second_retire_is_rejected(asset):
    client = client_for("TECHNICIAN")[0]
    assert client.post(retire_url(asset)).status_code == 200

    response = client.post(retire_url(asset))

    assert response.status_code == 400
    assert response.json() == {"status": [NOT_AVAILABLE]}


def test_reactivate_available_asset_is_rejected(asset):
    response = client_for("TECHNICIAN")[0].post(reactivate_url(asset))

    assert response.status_code == 400
    assert response.json() == {"status": [NOT_RETIRED]}


def test_retire_archived_or_missing_asset_returns_404(asset):
    client = client_for("TECHNICIAN")[0]
    asset.is_deleted = True
    asset.save(update_fields=("is_deleted",))

    assert client.post(retire_url(asset)).status_code == 404
    assert client.post("/api/assets/999999/retire/").status_code == 404
    assert client.post("/api/assets/999999/reactivate/").status_code == 404


def test_retire_requires_csrf(asset, db):
    user = get_user_model().objects.create_user(
        username="csrf-tech", password="test-password", role="TECHNICIAN"
    )
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)

    assert client.post(retire_url(asset)).status_code == 403
    asset.refresh_from_db()
    assert asset.status == Asset.Status.AVAILABLE


def test_retired_asset_remains_listed(asset):
    client = client_for("TECHNICIAN")[0]
    client.post(retire_url(asset))

    response = client.get("/api/assets/", {"status": "Retired"})

    assert response.status_code == 200
    assert [row["asset_identifier"] for row in response.json()["results"]] == ["LIFE-001"]


def test_retired_asset_requires_reactivation_before_checkout(asset, borrower):
    client, technician = client_for("TECHNICIAN")
    roster = AnnualBorrowerRoster.objects.create(year=2026, imported_by=technician)
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=roster,
        borrower=borrower,
        username="sample",
    )
    checkout = {
        "asset_id": asset.pk,
        "borrower_id": borrower.pk,
        "expected_return_date": "2099-01-01",
    }
    client.post(retire_url(asset))

    refused = client.post("/api/loans/", checkout, format="json")
    assert refused.status_code == 400
    assert "This asset is not available for checkout." in str(refused.json())
    assert Loan.objects.filter(asset=asset).count() == 0

    client.post(reactivate_url(asset))
    accepted = client.post("/api/loans/", checkout, format="json")
    assert accepted.status_code == 201
    asset.refresh_from_db()
    assert asset.status == Asset.Status.ON_LOAN


@pytest.mark.django_db(transaction=True)
def test_concurrent_retires_only_one_succeeds(asset):
    technician = get_user_model().objects.create_user(
        username="concurrent-tech", password="test-password", role="TECHNICIAN"
    )
    barrier = Barrier(2)

    def retire(_):
        close_old_connections()
        try:
            client = APIClient()
            client.force_authenticate(user=technician)
            barrier.wait(timeout=10)
            return client.post(retire_url(asset)).status_code
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(retire, range(2)))

    assert sorted(results) == [200, 400]
    asset.refresh_from_db()
    assert asset.status == Asset.Status.RETIRED
