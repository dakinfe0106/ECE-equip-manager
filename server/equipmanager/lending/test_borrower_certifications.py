import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from rest_framework.test import APIClient

from inventory.models import Certification

from .models import Borrower, BorrowerCertification


def client_for(role):
    user = get_user_model().objects.create_user(
        username=f"cert-{role.lower()}",
        password="test-password",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def technician_client(db):
    return client_for("TECHNICIAN")


@pytest.fixture
def borrower(db):
    return Borrower.objects.create(unb_id="UNB-CERT", first_name="Ada")


@pytest.fixture
def whmis(db):
    return Certification.objects.create(name="WHMIS")


@pytest.fixture
def ece_safety(db):
    return Certification.objects.create(name="ECE Safety")


def detail_url(borrower):
    return f"/api/borrowers/{borrower.borrower_id}/"


def test_borrower_certification_uses_composite_primary_key(borrower, whmis):
    BorrowerCertification.objects.create(borrower=borrower, certification=whmis)

    with pytest.raises(IntegrityError), transaction.atomic():
        BorrowerCertification.objects.create(borrower=borrower, certification=whmis)


def test_borrower_and_certification_links_are_protected(borrower, whmis):
    BorrowerCertification.objects.create(borrower=borrower, certification=whmis)

    with pytest.raises(ProtectedError):
        whmis.delete()
    with pytest.raises(ProtectedError):
        borrower.delete()


def test_detail_returns_empty_certifications_by_default(technician_client, borrower):
    response = technician_client.get(detail_url(borrower))

    assert response.status_code == 200
    assert response.data["certifications"] == []


def test_detail_lists_assigned_certifications_by_name(
    technician_client, borrower, whmis, ece_safety
):
    borrower.certifications.set([whmis, ece_safety])

    response = technician_client.get(detail_url(borrower))

    assert response.data["certifications"] == [
        {"certification_id": ece_safety.certification_id, "name": "ECE Safety"},
        {"certification_id": whmis.certification_id, "name": "WHMIS"},
    ]


def test_create_borrower_with_certifications(technician_client, whmis, ece_safety):
    response = technician_client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-NEW-CERT",
            "first_name": "Kobi",
            "certification_ids": [whmis.certification_id, ece_safety.certification_id],
        },
        format="json",
    )

    assert response.status_code == 201
    borrower = Borrower.objects.get(unb_id="UNB-NEW-CERT")
    assert set(borrower.certifications.all()) == {whmis, ece_safety}


def test_create_borrower_without_certifications_still_works(technician_client):
    response = technician_client.post(
        "/api/borrowers/",
        {"unb_id": "UNB-NO-CERT", "first_name": "Kobi"},
        format="json",
    )

    assert response.status_code == 201
    assert not Borrower.objects.get(unb_id="UNB-NO-CERT").certifications.exists()


def test_create_borrower_rejects_invalid_certifications_and_saves_nothing(
    technician_client, whmis
):
    response = technician_client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-BAD-CERT",
            "first_name": "Kobi",
            "certification_ids": [whmis.certification_id, 9999],
        },
        format="json",
    )

    assert response.status_code == 400
    assert "certification_ids" in response.data
    assert not Borrower.objects.filter(unb_id="UNB-BAD-CERT").exists()


def test_patch_assigns_multiple_certifications(
    technician_client, borrower, whmis, ece_safety
):
    response = technician_client.patch(
        detail_url(borrower),
        {"certification_ids": [whmis.certification_id, ece_safety.certification_id]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["name"] for item in response.data["certifications"]] == [
        "ECE Safety",
        "WHMIS",
    ]
    assert set(borrower.certifications.all()) == {whmis, ece_safety}


def test_patch_replaces_set_so_unlisted_certifications_are_removed(
    technician_client, borrower, whmis, ece_safety
):
    borrower.certifications.set([whmis, ece_safety])

    response = technician_client.patch(
        detail_url(borrower),
        {"certification_ids": [ece_safety.certification_id]},
        format="json",
    )

    assert response.status_code == 200
    assert set(borrower.certifications.all()) == {ece_safety}


def test_patch_with_empty_list_removes_all_certifications(
    technician_client, borrower, whmis
):
    borrower.certifications.set([whmis])

    response = technician_client.patch(
        detail_url(borrower), {"certification_ids": []}, format="json"
    )

    assert response.status_code == 200
    assert response.data["certifications"] == []
    assert not borrower.certifications.exists()


def test_patch_without_certification_ids_keeps_existing_certifications(
    technician_client, borrower, whmis
):
    borrower.certifications.set([whmis])

    response = technician_client.patch(
        detail_url(borrower), {"first_name": "Adeline"}, format="json"
    )

    assert response.status_code == 200
    assert response.data["first_name"] == "Adeline"
    assert set(borrower.certifications.all()) == {whmis}


def test_patch_can_change_name_and_certifications_together(
    technician_client, borrower, whmis
):
    response = technician_client.patch(
        detail_url(borrower),
        {"first_name": "Adeline", "certification_ids": [whmis.certification_id]},
        format="json",
    )

    assert response.status_code == 200
    borrower.refresh_from_db()
    assert borrower.first_name == "Adeline"
    assert set(borrower.certifications.all()) == {whmis}


def test_patch_prevents_duplicate_assignments(technician_client, borrower, whmis):
    response = technician_client.patch(
        detail_url(borrower),
        {"certification_ids": [whmis.certification_id, whmis.certification_id]},
        format="json",
    )

    assert response.status_code == 400
    assert "certification_ids" in response.data
    assert not borrower.certifications.exists()


def test_patch_rejects_unknown_certification_and_keeps_existing(
    technician_client, borrower, whmis
):
    borrower.certifications.set([whmis])

    response = technician_client.patch(
        detail_url(borrower), {"certification_ids": [9999]}, format="json"
    )

    assert response.status_code == 400
    assert set(borrower.certifications.all()) == {whmis}


def test_failed_update_does_not_change_certifications(
    technician_client, borrower, whmis, ece_safety
):
    borrower.certifications.set([whmis])

    response = technician_client.patch(
        detail_url(borrower),
        {"first_name": "   ", "certification_ids": [ece_safety.certification_id]},
        format="json",
    )

    assert response.status_code == 400
    assert set(borrower.certifications.all()) == {whmis}


def test_administrator_can_assign_certifications(borrower, whmis):
    response = client_for("ADMINISTRATOR").patch(
        detail_url(borrower),
        {"certification_ids": [whmis.certification_id]},
        format="json",
    )

    assert response.status_code == 200
    assert set(borrower.certifications.all()) == {whmis}


def test_faculty_cannot_assign_certifications(borrower, whmis):
    response = client_for("FACULTY").patch(
        detail_url(borrower),
        {"certification_ids": [whmis.certification_id]},
        format="json",
    )

    assert response.status_code == 403
    assert not borrower.certifications.exists()


def test_unauthenticated_user_cannot_assign_certifications(borrower, whmis):
    response = APIClient().patch(
        detail_url(borrower),
        {"certification_ids": [whmis.certification_id]},
        format="json",
    )

    assert response.status_code in (401, 403)
    assert not borrower.certifications.exists()


def test_certifications_remain_after_name_edit_and_in_detail(
    technician_client, borrower, whmis
):
    borrower.certifications.set([whmis])

    technician_client.patch(detail_url(borrower), {"first_name": "Adeline"}, format="json")
    response = technician_client.get(detail_url(borrower))

    assert [item["name"] for item in response.data["certifications"]] == ["WHMIS"]
