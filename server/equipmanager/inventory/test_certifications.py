import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from .models import Asset, Category, Certification, EquipmentType


@pytest.fixture
def technician_client(db):
    user = get_user_model().objects.create_user(
        username="certification-tech",
        password="test-password",
        role="TECHNICIAN",
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def faculty_client(db):
    user = get_user_model().objects.create_user(
        username="certification-faculty",
        password="test-password",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def equipment_type(db):
    category = Category.objects.create(name="Tools")
    return EquipmentType.objects.create(category=category, name="Power tools")


def test_certification_catalog_lists_and_creates_names(technician_client):
    created = technician_client.post(
        "/api/certifications/",
        {"name": "  WHMIS  "},
        format="json",
    )

    assert created.status_code == 201
    assert created.data["name"] == "WHMIS"
    assert technician_client.get("/api/certifications/").data == [created.data]


@pytest.mark.parametrize("name", ["", "   "])
def test_certification_name_is_required(technician_client, name):
    response = technician_client.post(
        "/api/certifications/",
        {"name": name},
        format="json",
    )

    assert response.status_code == 400
    assert response.data["name"] == ["Enter a certification name."]


def test_certification_names_are_unique_ignoring_case(technician_client):
    Certification.objects.create(name="Lab Safety")

    response = technician_client.post(
        "/api/certifications/",
        {"name": "LAB SAFETY"},
        format="json",
    )

    assert response.status_code == 400
    assert response.data["name"] == [
        "A certification with this name already exists."
    ]


def test_certification_name_constraint_rejects_case_insensitive_duplicates(db):
    Certification.objects.create(name="Electrical Safety")

    with pytest.raises(IntegrityError), transaction.atomic():
        Certification.objects.create(name="electrical safety")


def test_certification_catalog_requires_authentication_and_limits_writes(
    faculty_client,
):
    assert APIClient().get("/api/certifications/").status_code == 403
    assert faculty_client.get("/api/certifications/").status_code == 200

    response = faculty_client.post(
        "/api/certifications/",
        {"name": "Faculty certification"},
        format="json",
    )

    assert response.status_code == 403
    assert not Certification.objects.filter(name="Faculty certification").exists()


def test_equipment_type_requirements_can_be_replaced_and_cleared(
    technician_client,
    equipment_type,
):
    whmis = Certification.objects.create(name="WHMIS")
    lab_safety = Certification.objects.create(name="Lab Safety")

    updated = technician_client.put(
        f"/api/equipment-types/{equipment_type.type_id}/certifications/",
        {"certification_ids": [whmis.certification_id, lab_safety.certification_id]},
        format="json",
    )

    assert updated.status_code == 200
    assert updated.data["required_certifications"] == [
        {"certification_id": lab_safety.certification_id, "name": "Lab Safety"},
        {"certification_id": whmis.certification_id, "name": "WHMIS"},
    ]
    assert technician_client.get(
        f"/api/equipment-types/{equipment_type.type_id}/certifications/"
    ).data == updated.data

    cleared = technician_client.put(
        f"/api/equipment-types/{equipment_type.type_id}/certifications/",
        {"certification_ids": []},
        format="json",
    )

    assert cleared.status_code == 200
    assert cleared.data["required_certifications"] == []


def test_equipment_type_requirements_reject_duplicate_and_unknown_certifications(
    technician_client,
    equipment_type,
):
    certification = Certification.objects.create(name="WHMIS")
    url = f"/api/equipment-types/{equipment_type.type_id}/certifications/"

    duplicate = technician_client.put(
        url,
        {
            "certification_ids": [
                certification.certification_id,
                certification.certification_id,
            ]
        },
        format="json",
    )
    unknown = technician_client.put(
        url,
        {"certification_ids": [certification.certification_id + 100]},
        format="json",
    )

    assert duplicate.status_code == 400
    assert duplicate.data["certification_ids"] == [
        "Do not include the same certification more than once."
    ]
    assert unknown.status_code == 400
    assert "certification_ids" in unknown.data
    assert not equipment_type.certifications.exists()


def test_faculty_can_view_but_cannot_change_equipment_type_requirements(
    faculty_client,
    equipment_type,
):
    certification = Certification.objects.create(name="WHMIS")

    response = faculty_client.put(
        f"/api/equipment-types/{equipment_type.type_id}/certifications/",
        {"certification_ids": [certification.certification_id]},
        format="json",
    )

    assert response.status_code == 403
    assert not equipment_type.certifications.exists()


def test_asset_response_includes_equipment_type_requirements(
    technician_client,
    equipment_type,
):
    certification = Certification.objects.create(name="Lab Safety")
    equipment_type.certifications.add(certification)
    asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="TOOL-001",
        name="Test meter",
    )

    response = technician_client.get(f"/api/assets/{asset.asset_id}/")

    assert response.status_code == 200
    assert response.data["equipment_type"]["required_certifications"] == [
        {"certification_id": certification.certification_id, "name": "Lab Safety"}
    ]


def test_requirements_remain_after_an_asset_update(technician_client, equipment_type):
    certification = Certification.objects.create(name="Lab Safety")
    equipment_type.certifications.add(certification)
    asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="TOOL-002",
        name="Test meter",
    )
    expected = [{"certification_id": certification.certification_id, "name": "Lab Safety"}]

    response = technician_client.patch(
        f"/api/assets/{asset.asset_id}/",
        {"name": "Renamed meter"},
        format="json",
    )
    detail = technician_client.get(f"/api/assets/{asset.asset_id}/")

    assert response.status_code == 200
    assert response.data["equipment_type"]["required_certifications"] == expected
    assert detail.data["equipment_type"]["required_certifications"] == expected
    assert equipment_type.certifications.count() == 1
