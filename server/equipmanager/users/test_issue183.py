
"""Focused regression tests for Issue #183 technician account editing."""

from collections.abc import Mapping
from typing import Any, Protocol, cast

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

User = get_user_model()


class APIResponse(Protocol):
    """Attributes exposed by Django REST Framework test responses."""

    status_code: int
    data: Mapping[str, Any]


def patch_account(
    client: APIClient,
    url: str,
    data: dict[str, Any],
) -> APIResponse:
    """Send a PATCH request with a type-safe response annotation."""
    response = client.patch(url, data, format="json")
    return cast(APIResponse, response)


@pytest.fixture
def edit_accounts():
    editor = User.objects.create_user(
        username="editor-tech",
        password="synthetic-password",
        role="TECHNICIAN",
        first_name="Editor",
        email="editor@example.test",
    )
    target = User.objects.create_user(
        username="target-tech",
        password="target-password",
        role="TECHNICIAN",
        first_name="Target",
        last_name="Person",
        email="target@example.test",
    )
    return editor, target


@pytest.mark.django_db
def test_technician_can_patch_permitted_fields_only(edit_accounts):
    editor, target = edit_accounts
    client = APIClient()
    client.force_authenticate(editor)

    response = patch_account(
        client,
        f"/api/technicians/{target.pk}/",
        {
            "first_name": "Updated",
            "last_name": "Name",
            "email": "updated@example.test",
            "username": "changed-user",
            "role": "ADMINISTRATOR",
            "is_active": False,
        },
    )

    assert response.status_code == 200
    target.refresh_from_db()

    assert (target.first_name, target.last_name, target.email) == (
        "Updated",
        "Name",
        "updated@example.test",
    )
    assert target.username == "target-tech"
    assert target.role == "TECHNICIAN"
    assert target.is_active is True
    assert response.data["username"] == "target-tech"
    assert response.data["role"] == "TECHNICIAN"


@pytest.mark.django_db
def test_technician_cannot_edit_their_own_profile_from_account_management(edit_accounts):
    editor, _target = edit_accounts
    client = APIClient()
    client.force_authenticate(editor)

    response = patch_account(
        client,
        f"/api/technicians/{editor.pk}/",
        {"first_name": "Changed"},
    )

    assert response.status_code == 403
    assert response.data["detail"] == "Update your own profile in Account Settings."
    editor.refresh_from_db()
    assert editor.first_name == "Editor"


@pytest.mark.django_db
def test_patch_rejects_blank_first_name_and_invalid_email(edit_accounts):
    editor, target = edit_accounts
    client = APIClient()
    client.force_authenticate(editor)

    blank_name = patch_account(
        client,
        f"/api/technicians/{target.pk}/",
        {"first_name": "  "},
    )
    invalid_email = patch_account(
        client,
        f"/api/technicians/{target.pk}/",
        {"email": "not-an-email"},
    )

    assert blank_name.status_code == 400
    assert "first_name" in blank_name.data
    assert invalid_email.status_code == 400
    assert "email" in invalid_email.data


@pytest.mark.django_db
def test_patch_returns_404_for_missing_or_non_technician_target(edit_accounts):
    editor, _target = edit_accounts
    faculty = User.objects.create_user(
        username="faculty-target",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(editor)

    assert patch_account(
        client,
        "/api/technicians/999999/",
        {"first_name": "X"},
    ).status_code == 404

    assert patch_account(
        client,
        f"/api/technicians/{faculty.pk}/",
        {"first_name": "X"},
    ).status_code == 404


@pytest.mark.django_db
@pytest.mark.parametrize("role", ["FACULTY", "ADMINISTRATOR"])
def test_non_technicians_cannot_edit_technician_accounts(edit_accounts, role):
    _editor, target = edit_accounts
    user = User.objects.create_user(
        username=f"{role.lower()}-editor",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user)

    response = patch_account(
        client,
        f"/api/technicians/{target.pk}/",
        {"first_name": "Changed"},
    )

    assert response.status_code == 403


@pytest.mark.django_db
def test_anonymous_user_cannot_edit_technician_accounts(edit_accounts):
    _editor, target = edit_accounts
    client = APIClient()

    response = patch_account(
        client,
        f"/api/technicians/{target.pk}/",
        {"first_name": "Changed"},
    )

    assert response.status_code == 403
