import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from maintenance.models import MaintenanceRecord

from .models import Asset, Category, EquipmentType
from .test_imports import FOUR_STATUSES, HEADER, row, workbook_file

VALIDATE_URL = "/api/assets/import/validate/"
IMPORT_URL = "/api/assets/import/"


def make_user(username, role="TECHNICIAN", **fields):
    return get_user_model().objects.create_user(
        username=username, password="test-password", role=role, **fields
    )


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def post(client, url, sheets=None, **data):
    if sheets is not None:
        data["file"] = workbook_file(sheets)
    return client.post(url, data, format="multipart")


@pytest.mark.django_db
@pytest.mark.parametrize("role", ("TECHNICIAN", "ADMINISTRATOR"))
def test_staff_can_validate(role):
    response = post(client_for(make_user("staff", role=role)), VALIDATE_URL, {"Lab Kits": FOUR_STATUSES})

    assert response.status_code == 200
    assert response.data["totals"]["added"] == 4
    assert Asset.objects.count() == 0


@pytest.mark.django_db
def test_faculty_and_anonymous_are_refused():
    faculty = client_for(make_user("faculty", role="FACULTY"))
    for client in (faculty, APIClient()):
        for url in (VALIDATE_URL, IMPORT_URL):
            assert post(client, url, {"Lab Kits": [HEADER, row()]}).status_code == 403
    assert Asset.objects.count() == 0


@pytest.mark.django_db
def test_import_requires_csrf():
    make_user("csrf-tech")
    client = APIClient(enforce_csrf_checks=True)
    assert client.login(username="csrf-tech", password="test-password")

    response = post(client, IMPORT_URL, {"Lab Kits": [HEADER, row()]})

    assert response.status_code == 403
    assert Asset.objects.count() == 0


@pytest.mark.django_db
def test_import_returns_201_and_creates_assets():
    technician = make_user("repair-tech")
    admin = client_for(make_user("admin", role="ADMINISTRATOR"))

    response = post(admin, IMPORT_URL, {"Lab Kits": FOUR_STATUSES}, repair_technician_id=technician.pk)

    assert response.status_code == 201
    assert response.data["totals"]["added"] == 4
    assert Asset.objects.count() == 4
    assert MaintenanceRecord.objects.get().technician == technician


@pytest.mark.django_db
def test_missing_file():
    client = client_for(make_user("tech"))

    missing = client.post(IMPORT_URL, {}, format="multipart")
    unreadable = client.post(
        VALIDATE_URL, {"file": SimpleUploadedFile("notes.xlsx", b"not a workbook")}, format="multipart"
    )

    assert (missing.status_code, missing.data) == (400, {"file": ["Choose an .xlsx file."]})
    assert (unreadable.status_code, unreadable.data) == (
        400,
        {"file": ["The file is not a readable .xlsx workbook."]},
    )


@pytest.mark.django_db
def test_technician_errors():
    client = client_for(make_user("admin", role="ADMINISTRATOR"))
    faculty = make_user("faculty", role="FACULTY")

    required = post(client, IMPORT_URL, {"Lab Kits": FOUR_STATUSES})
    invalid = post(client, IMPORT_URL, {"Lab Kits": FOUR_STATUSES}, repair_technician_id=faculty.pk)
    not_a_number = post(client, VALIDATE_URL, {"Lab Kits": FOUR_STATUSES}, repair_technician_id="abc")

    assert (required.status_code, required.data) == (
        400,
        {"repair_technician_id": ["Choose a technician for the repair records."]},
    )
    assert (invalid.status_code, invalid.data) == (
        400,
        {"repair_technician_id": ["Choose an active technician."]},
    )
    assert not_a_number.status_code == 400
    assert list(not_a_number.data) == ["repair_technician_id"]
    assert Asset.objects.count() == 0


@pytest.mark.django_db
def test_import_routes_do_not_shadow_asset_routes():
    category = Category.objects.create(name="Lab Kits")
    equipment_type = EquipmentType.objects.create(category=category, name="Digital")
    asset = Asset.objects.create(type=equipment_type, name="Kit A")

    response = client_for(make_user("tech")).get(f"/api/assets/{asset.pk}/")

    assert response.status_code == 200
