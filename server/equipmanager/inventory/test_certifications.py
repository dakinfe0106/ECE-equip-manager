import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from .models import Certification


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
