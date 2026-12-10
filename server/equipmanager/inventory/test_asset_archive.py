from datetime import date
from io import BytesIO

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from lending.models import (
    AnnualBorrowerRoster,
    AnnualBorrowerRosterEntry,
    Borrower,
    DamageFlag,
    Loan,
)
from maintenance.models import MaintenanceRecord

from .models import Asset, Category, Certification, EquipmentType
from .services import (
    ASSET_IN_MAINTENANCE,
    ASSET_ON_LOAN,
    CATEGORY_ARCHIVED,
    TYPE_ARCHIVED,
    AssetLifecycleRuleError,
    archive_asset,
    restore_asset,
)


@pytest.fixture
def equipment_type(db):
    category = Category.objects.create(name="Test Equipment")
    return EquipmentType.objects.create(category=category, name="Oscilloscopes")


@pytest.fixture
def asset(equipment_type):
    return Asset.objects.create(
        type=equipment_type,
        asset_identifier="ARCH-001",
        name="Bench scope",
        serial_number="SERIAL-001",
        acquisition_date=date(2024, 3, 15),
    )


@pytest.fixture
def technician(db):
    return get_user_model().objects.create_user(
        username="archive-tech",
        password="test-password",
        role="TECHNICIAN",
    )


@pytest.fixture
def borrower(db):
    return Borrower.objects.create(first_name="Sample", unb_id="S0000001")


def client_for(role="TECHNICIAN"):
    user = get_user_model().objects.create_user(
        username=f"archive-{role.lower()}",
        password="test-password",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client, user


def test_archive_and_restore_preserve_status_identity_and_history(
    asset, borrower, technician
):
    asset.status = Asset.Status.RETIRED
    asset.save(update_fields=("status",))
    certification = Certification.objects.create(name="Electrical Safety")
    asset.type.certifications.add(certification)
    loan = Loan.objects.create(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2024, 4, 1),
        expected_return_date=date(2024, 4, 10),
        actual_return_date=date(2024, 4, 8),
        return_condition=Loan.ReturnCondition.INTACT,
    )
    damage = DamageFlag.objects.create(
        borrower=borrower,
        asset=asset,
        incident_date=date(2024, 4, 8),
        reason="Test damage record",
        reviewed_by=technician,
        reviewed_at=timezone.now(),
    )
    maintenance = MaintenanceRecord.objects.create(
        asset=asset,
        technician=technician,
        maintenance_type=MaintenanceRecord.MaintenanceType.INSPECTION,
        priority=MaintenanceRecord.Priority.LOW,
        start_date=date(2024, 5, 1),
        end_date=date(2024, 5, 2),
    )
    loan_before = Loan.objects.filter(pk=loan.pk).values().get()
    damage_before = DamageFlag.objects.filter(pk=damage.pk).values().get()
    maintenance_before = MaintenanceRecord.objects.filter(pk=maintenance.pk).values().get()
    asset_id = asset.pk
    type_id = asset.type_id

    archived = archive_asset(asset_id=asset_id)

    assert archived.pk == asset_id
    assert archived.asset_identifier == "ARCH-001"
    assert archived.serial_number == "SERIAL-001"
    assert archived.status == Asset.Status.RETIRED
    assert archived.is_deleted is True

    restored = restore_asset(asset_id=asset_id)

    assert restored.pk == asset_id
    assert restored.type_id == type_id
    assert restored.asset_identifier == "ARCH-001"
    assert restored.serial_number == "SERIAL-001"
    assert restored.status == Asset.Status.RETIRED
    assert restored.is_deleted is False
    assert restored.type.certifications.filter(pk=certification.pk).exists()
    assert Loan.objects.filter(pk=loan.pk).values().get() == loan_before
    assert DamageFlag.objects.filter(pk=damage.pk).values().get() == damage_before
    assert MaintenanceRecord.objects.filter(pk=maintenance.pk).values().get() == maintenance_before


@pytest.mark.parametrize(
    ("status", "expected_error"),
    (
        (Asset.Status.ON_LOAN, ASSET_ON_LOAN),
        (Asset.Status.UNDER_MAINTENANCE, ASSET_IN_MAINTENANCE),
    ),
)
def test_archive_rejects_non_available_operational_states(asset, status, expected_error):
    asset.status = status
    asset.save(update_fields=("status",))

    with pytest.raises(AssetLifecycleRuleError) as excinfo:
        archive_asset(asset_id=asset.pk)

    assert excinfo.value.detail == {"status": expected_error}
    asset.refresh_from_db()
    assert asset.is_deleted is False
    assert asset.status == status


def test_archive_rejects_open_loan_even_if_status_is_available(asset, borrower):
    Loan.objects.create(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2024, 4, 1),
        expected_return_date=date(2024, 4, 10),
    )

    with pytest.raises(AssetLifecycleRuleError) as excinfo:
        archive_asset(asset_id=asset.pk)

    assert excinfo.value.detail == {"status": ASSET_ON_LOAN}
    asset.refresh_from_db()
    assert asset.is_deleted is False


def test_archive_rejects_open_maintenance_even_if_status_is_available(asset, technician):
    MaintenanceRecord.objects.create(
        asset=asset,
        technician=technician,
        maintenance_type=MaintenanceRecord.MaintenanceType.REPAIR,
        priority=MaintenanceRecord.Priority.HIGH,
        start_date=date(2024, 5, 1),
    )

    with pytest.raises(AssetLifecycleRuleError) as excinfo:
        archive_asset(asset_id=asset.pk)

    assert excinfo.value.detail == {"status": ASSET_IN_MAINTENANCE}
    asset.refresh_from_db()
    assert asset.is_deleted is False


@pytest.mark.parametrize(
    ("archived_record", "expected_error"),
    (("type", TYPE_ARCHIVED), ("category", CATEGORY_ARCHIVED)),
)
def test_restore_rejects_archived_parent(asset, archived_record, expected_error):
    asset.is_deleted = True
    asset.save(update_fields=("is_deleted",))
    parent = asset.type if archived_record == "type" else asset.type.category
    parent.is_deleted = True
    parent.save(update_fields=("is_deleted",))

    with pytest.raises(AssetLifecycleRuleError) as excinfo:
        restore_asset(asset_id=asset.pk)

    assert excinfo.value.detail == {"detail": expected_error}
    asset.refresh_from_db()
    assert asset.is_deleted is True


def test_asset_list_deleted_filters_expose_archive_state(asset):
    archived = Asset.objects.create(
        type=asset.type,
        asset_identifier="ARCH-002",
        name="Archived scope",
        is_deleted=True,
    )
    archived_type = EquipmentType.objects.create(
        category=asset.type.category,
        name="Archived type",
        is_deleted=True,
    )
    active_with_archived_type = Asset.objects.create(
        type=archived_type,
        asset_identifier="ARCH-003",
        name="Hidden active scope",
    )
    archived_category = Category.objects.create(name="Archived category", is_deleted=True)
    type_in_archived_category = EquipmentType.objects.create(
        category=archived_category,
        name="Old meters",
    )
    archived_under_archived_category = Asset.objects.create(
        type=type_in_archived_category,
        asset_identifier="ARCH-004",
        name="Archived meter",
        is_deleted=True,
    )
    client = client_for()[0]

    default = client.get("/api/assets/")
    all_assets = client.get("/api/assets/", {"deleted": "all"})
    archived_assets = client.get("/api/assets/", {"deleted": "true"})

    assert default.status_code == 200
    assert [row["asset_identifier"] for row in default.json()["results"]] == ["ARCH-001"]
    assert [row["asset_identifier"] for row in all_assets.json()["results"]] == [
        "ARCH-001",
        "ARCH-002",
        "ARCH-004",
    ]
    assert [row["asset_identifier"] for row in archived_assets.json()["results"]] == [
        "ARCH-002",
        "ARCH-004",
    ]
    archived_row = next(
        row for row in all_assets.json()["results"] if row["asset_id"] == archived.pk
    )
    assert archived_row["is_deleted"] is True
    assert archived_row["equipment_type"]["is_deleted"] is False
    assert archived_row["equipment_type"]["category"]["is_deleted"] is False
    archived_parent_row = next(
        row
        for row in all_assets.json()["results"]
        if row["asset_id"] == archived_under_archived_category.pk
    )
    assert archived_parent_row["equipment_type"]["category"]["is_deleted"] is True
    assert not any(
        row["asset_id"] == active_with_archived_type.pk
        for row in all_assets.json()["results"]
    )
    assert client.get("/api/assets/", {"deleted": "invalid"}).status_code == 400


def test_archive_and_restore_api_permissions_and_responses(asset):
    client, _ = client_for()
    response = client.post(f"/api/assets/{asset.pk}/archive/")

    assert response.status_code == 200
    assert response.json()["is_deleted"] is True
    assert response.json()["status"] == Asset.Status.AVAILABLE
    restored = client.post(f"/api/assets/{asset.pk}/restore/")
    assert restored.status_code == 200
    assert restored.json()["is_deleted"] is False

    faculty = client_for("FACULTY")[0]
    asset.is_deleted = True
    asset.save(update_fields=("is_deleted",))
    assert faculty.post(f"/api/assets/{asset.pk}/restore/").status_code == 403
    assert APIClient().post(f"/api/assets/{asset.pk}/restore/").status_code == 403


def test_archive_requires_csrf(asset):
    user = get_user_model().objects.create_user(
        username="archive-csrf-tech",
        password="test-password",
        role="TECHNICIAN",
    )
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)

    assert client.post(f"/api/assets/{asset.pk}/archive/").status_code == 403
    asset.refresh_from_db()
    assert asset.is_deleted is False


def test_archived_asset_cannot_be_checked_out_or_placed_in_maintenance(
    asset, borrower, technician
):
    client, user = client_for()
    roster = AnnualBorrowerRoster.objects.create(year=2026, imported_by=user)
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=roster,
        borrower=borrower,
        username="sample",
    )
    archive_asset(asset_id=asset.pk)

    checkout = client.post(
        "/api/loans/",
        {
            "asset_id": asset.pk,
            "borrower_id": borrower.pk,
            "expected_return_date": "2099-01-01",
        },
        format="json",
    )
    maintenance = client.post(
        "/api/maintenance-records/",
        {
            "asset_id": asset.pk,
            "technician_id": technician.pk,
            "maintenance_type": MaintenanceRecord.MaintenanceType.REPAIR,
            "priority": MaintenanceRecord.Priority.HIGH,
            "start_date": timezone.localdate().isoformat(),
        },
        format="json",
    )

    assert checkout.status_code == 400
    assert Loan.objects.filter(asset=asset).count() == 0
    assert maintenance.status_code == 400
    assert MaintenanceRecord.objects.filter(asset=asset).count() == 0


def test_archive_excludes_asset_from_dashboard_export_and_availability(asset):
    client = client_for()[0]
    archive_asset(asset_id=asset.pk)

    dashboard = client.get("/api/dashboard/")
    export = client.get("/api/assets/export/")
    availability = client.get("/api/analytics/availability-summary/")

    assert dashboard.status_code == 200
    assert dashboard.json() == {
        "total_assets": 0,
        "available_assets": 0,
        "on_loan_assets": 0,
        "under_maintenance_assets": 0,
    }
    workbook = load_workbook(BytesIO(export.content), read_only=True)
    rows = list(workbook["Inventory"].iter_rows(values_only=True))
    assert len(rows) == 1
    assert availability.status_code == 200
    assert availability.json() == {"rows": []}
