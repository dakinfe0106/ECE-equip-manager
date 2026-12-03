from datetime import UTC, date, datetime

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from inventory.models import Asset, Category, EquipmentType

from .annual_borrower_import import (
    AnnualBorrowerImportError,
    parse_annual_borrower_roster,
)
from .models import (
    AnnualBorrowerRoster,
    AnnualBorrowerRosterEntry,
    Borrower,
    DamageFlag,
    Loan,
)


@pytest.fixture
def annual_import_client(db):
    technician = get_user_model().objects.create_user(
        username="annual-import-tech",
        role="TECHNICIAN",
    )
    client = APIClient()
    client.force_authenticate(user=technician)
    return client, technician


def upload(client, text, file_name="borrowers.csv"):
    return client.post(
        "/api/borrowers/annual-import/",
        {"file": SimpleUploadedFile(file_name, text.encode(), content_type="text/plain")},
        format="multipart",
    )


@pytest.mark.parametrize("file_name", ["roster.csv", "roster.txt"])
def test_parser_accepts_csv_text_files_and_duplicate_names(file_name):
    year, rows = parse_annual_borrower_roster(
        file_name=file_name,
        content=(
            b"ID,Username,Year\n"
            b" UNB-1 ,shared-name,2026\n"
            b"UNB-2,shared-name,2026\n"
        ),
    )

    assert year == 2026
    assert [(row.unb_id, row.username) for row in rows] == [
        ("UNB-1", "shared-name"),
        ("UNB-2", "shared-name"),
    ]


@pytest.mark.parametrize("year", [1000, 9999])
def test_parser_accepts_supported_year_boundaries(year):
    parsed_year, _rows = parse_annual_borrower_roster(
        file_name="roster.csv",
        content=f"ID,Username,Year\nUNB-1,user,{year}\n".encode(),
    )

    assert parsed_year == year


@pytest.mark.parametrize(
    ("file_name", "content", "message"),
    [
        ("roster.xlsx", b"ID,Username,Year\n1,a,2026\n", "Upload a .txt or .csv file."),
        ("roster.csv", b"\xff", "The file must use UTF-8 text encoding."),
        ("roster.csv", b"UNB ID,Username,Year\n1,a,2026\n", "Use the exact headers"),
        ("roster.csv", b"ID,Username,Year\n1,a,2026\n1,b,2026\n", "duplicated"),
        ("roster.csv", b"ID,Username,Year\n1,a,2026\n2,b,2027\n", "same Year"),
        ("roster.csv", b"ID,Username,Year\n1,a,20\n", "four-digit"),
        ("roster.csv", b"ID,Username,Year\n1,a,0000\n", "between 1000 and 9999"),
        ("roster.csv", b"ID,Username,Year\n1,a,0999\n", "between 1000 and 9999"),
        ("roster.csv", b"ID,Username,Year\n1,a\n", "exactly ID"),
    ],
)
def test_parser_rejects_invalid_files_with_specific_errors(file_name, content, message):
    with pytest.raises(AnnualBorrowerImportError) as raised:
        parse_annual_borrower_roster(file_name=file_name, content=content)

    errors = raised.value.errors
    messages = " ".join(
        errors.get("file", [])
        + [
            message
            for row in errors.get("rows", [])
            for message in row["errors"]
        ]
    )
    assert message in messages


def test_import_matches_only_by_unb_id_and_preserves_existing_names(annual_import_client):
    client, _technician = annual_import_client
    existing = Borrower.objects.create(
        unb_id="UNB-EXISTING",
        display_name="Manually Saved Name",
        first_name="Existing",
        last_name="Name",
        is_manual_enrollment=True,
    )

    response = upload(
        client,
        "ID,Username,Year\nUNB-EXISTING,new-login,2026\nUNB-NEW,shared-login,2026\n",
    )

    assert response.status_code == 200
    assert response.data == {
        "year": 2026,
        "created_count": 1,
        "existing_count": 1,
        "authorized_count": 2,
        "deauthorized_count": 0,
        "newly_enrolled_borrowers": [
            {
                "unb_id": "UNB-EXISTING",
                "display_name": "Manually Saved Name",
                "record_created": False,
            },
            {
                "unb_id": "UNB-NEW",
                "display_name": "shared-login",
                "record_created": True,
            },
        ],
        "deauthorized_borrowers": [],
        "borrowers_with_outstanding_loans": [],
    }
    existing.refresh_from_db()
    assert (existing.first_name, existing.last_name) == ("Existing", "Name")
    assert existing.display_name == "Manually Saved Name"
    assert existing.is_manual_enrollment is True
    imported = Borrower.objects.get(unb_id="UNB-NEW")
    assert (imported.first_name, imported.last_name) == ("", "")
    assert imported.is_manual_enrollment is False
    assert AnnualBorrowerRosterEntry.objects.get(
        annual_roster__is_current=True,
        borrower=existing,
    ).username == "new-login"
    assert AnnualBorrowerRosterEntry.objects.get(
        annual_roster__is_current=True,
        borrower=imported,
    ).username == "shared-login"

    list_response = client.get("/api/borrowers/")
    imported_row = next(
        row for row in list_response.data["results"] if row["unb_id"] == "UNB-NEW"
    )
    assert imported_row["username"] == "shared-login"
    assert imported_row["display_name"] == "shared-login"
    assert imported_row["eligibility_status"] == "eligible"


def test_new_year_reconciles_authorization_without_deleting_history(annual_import_client):
    client, technician = annual_import_client
    category = Category.objects.create(name="Annual import tools")
    equipment_type = EquipmentType.objects.create(category=category, name="Meters")
    asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="ANNUAL-IMPORT-001",
        name="Meter",
    )
    previous_borrower = Borrower.objects.create(
        unb_id="UNB-OLD",
        first_name="Old",
        last_name="Borrower",
    )
    retained_borrower = Borrower.objects.create(
        unb_id="UNB-RETAINED",
        first_name="Retained",
        last_name="Borrower",
    )
    Borrower.objects.create(
        unb_id="UNB-NEWLY-AUTHORIZED",
        display_name="Existing Newly Authorized",
        first_name="Existing",
        last_name="Borrower",
    )
    previous_roster = AnnualBorrowerRoster.objects.create(
        year=2025,
        imported_by=technician,
    )
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=previous_roster,
        borrower=previous_borrower,
        username="old-user",
    )
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=previous_roster,
        borrower=retained_borrower,
        username="retained-user",
    )
    loan = Loan.objects.create(
        asset=asset,
        borrower=previous_borrower,
        checkout_date=date(2025, 1, 2),
        expected_return_date=date(2025, 1, 8),
    )
    returned_loan = Loan.objects.create(
        asset=asset,
        borrower=previous_borrower,
        checkout_date=date(2024, 1, 2),
        expected_return_date=date(2024, 1, 8),
        actual_return_date=date(2024, 1, 8),
        return_condition=Loan.ReturnCondition.INTACT,
    )
    retained_asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="ANNUAL-IMPORT-002",
        name="Second meter",
    )
    retained_loan = Loan.objects.create(
        asset=retained_asset,
        borrower=retained_borrower,
        checkout_date=date(2025, 1, 2),
        expected_return_date=date(2025, 1, 8),
    )
    DamageFlag.objects.create(
        borrower=previous_borrower,
        asset=asset,
        incident_date=date(2025, 1, 3),
        reason="Reviewed damage",
        reviewed_by=technician,
        reviewed_at=datetime(2025, 1, 3, 12, tzinfo=UTC),
    )

    response = upload(
        client,
        "ID,Username,Year\n"
        "UNB-RETAINED,retained-new,2026\n"
        "UNB-NEWLY-AUTHORIZED,existing-user,2026\n"
        "UNB-NEW,new-user,2026\n",
    )

    assert response.status_code == 200
    assert response.data["deauthorized_count"] == 1
    assert response.data["newly_enrolled_borrowers"] == [
        {
            "unb_id": "UNB-NEWLY-AUTHORIZED",
            "display_name": "Existing Newly Authorized",
            "record_created": False,
        },
        {
            "unb_id": "UNB-NEW",
            "display_name": "new-user",
            "record_created": True,
        },
    ]
    assert response.data["deauthorized_borrowers"] == [
        {"unb_id": "UNB-OLD", "display_name": "Old Borrower"}
    ]
    assert response.data["borrowers_with_outstanding_loans"] == [
        {
            "unb_id": "UNB-OLD",
            "display_name": "Old Borrower",
            "active_loans_count": 1,
        }
    ]
    assert AnnualBorrowerRoster.objects.get(year=2025).is_current is False
    assert AnnualBorrowerRoster.objects.get(year=2026).is_current is True
    assert Borrower.objects.get(pk=previous_borrower.pk).is_deleted is False
    assert Loan.objects.get(pk=loan.pk).borrower_id == previous_borrower.pk
    assert Loan.objects.get(pk=returned_loan.pk).actual_return_date == date(2024, 1, 8)
    assert Loan.objects.get(pk=retained_loan.pk).borrower_id == retained_borrower.pk
    assert DamageFlag.objects.filter(borrower=previous_borrower).count() == 1
    assert not AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower=previous_borrower,
    ).exists()

    visible = client.get("/api/borrowers/")
    old_row = next(
        row
        for row in visible.data["results"]
        if row["borrower_id"] == previous_borrower.pk
    )
    assert old_row["active_loans_count"] == 1
    assert old_row["username"] == "old-user"
    assert old_row["eligibility_status"] == "ineligible"


def test_same_year_reimport_replaces_roster_and_updates_username(annual_import_client):
    client, _ = annual_import_client
    first = upload(client, "ID,Username,Year\nUNB-A,first-user,2026\n")
    borrower_a = Borrower.objects.get(unb_id="UNB-A")
    borrower_b = Borrower.objects.create(
        unb_id="UNB-B",
        display_name="Manually Saved B Name",
        first_name="B",
        last_name="",
    )

    response = upload(
        client,
        "ID,Username,Year\nUNB-B,updated-user,2026\n",
    )

    assert first.status_code == 200
    assert response.status_code == 200
    assert response.data["created_count"] == 0
    assert response.data["existing_count"] == 1
    assert response.data["deauthorized_count"] == 1
    assert response.data["newly_enrolled_borrowers"] == [
        {
            "unb_id": "UNB-B",
            "display_name": "Manually Saved B Name",
            "record_created": False,
        }
    ]
    assert not AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower=borrower_a,
    ).exists()
    assert AnnualBorrowerRosterEntry.objects.get(
        annual_roster__is_current=True,
        borrower=borrower_b,
    ).username == "updated-user"
    borrower_b.refresh_from_db()
    assert borrower_b.display_name == "Manually Saved B Name"
    assert AnnualBorrowerRoster.objects.count() == 1


def test_older_year_and_archived_borrower_reject_without_reconciliation(
    annual_import_client,
):
    client, _technician = annual_import_client
    active = Borrower.objects.create(unb_id="UNB-ACTIVE", first_name="Active")
    archived = Borrower.objects.create(
        unb_id="UNB-ARCHIVED",
        first_name="Archived",
        is_deleted=True,
    )
    first = upload(client, "ID,Username,Year\nUNB-ACTIVE,active,2026\n")
    archived_response = upload(
        client,
        "ID,Username,Year\nUNB-ARCHIVED,archived,2027\n",
    )
    older_response = upload(client, "ID,Username,Year\nUNB-ACTIVE,old,2025\n")

    assert first.status_code == 200
    assert archived_response.status_code == 400
    assert archived_response.data["rows"][0]["line"] == 2
    assert older_response.status_code == 400
    assert "older than the current annual list" in older_response.data["file"][0]
    assert AnnualBorrowerRoster.objects.get(is_current=True).year == 2026
    assert AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower=active,
    ).exists()
    archived.refresh_from_db()
    assert archived.is_deleted is True


def test_invalid_upload_is_atomic_and_reports_all_duplicate_rows(annual_import_client):
    client, _ = annual_import_client
    existing_roster = upload(client, "ID,Username,Year\nUNB-OLD,old,2026\n")
    response = upload(
        client,
        "ID,Username,Year\nUNB-NEW,new,2027\nUNB-NEW,duplicate,2027\n",
    )

    assert existing_roster.status_code == 200
    assert response.status_code == 400
    assert [row["line"] for row in response.data["rows"]] == [2, 3]
    assert AnnualBorrowerRoster.objects.get(is_current=True).year == 2026
    assert Borrower.objects.filter(unb_id="UNB-NEW").count() == 0
    assert AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower__unb_id="UNB-OLD",
    ).exists()


@pytest.mark.parametrize("year", ["0000", "0999"])
def test_out_of_range_year_is_a_row_error_and_preserves_current_roster(
    annual_import_client, year
):
    client, _ = annual_import_client
    current_upload = upload(
        client,
        "ID,Username,Year\nUNB-CURRENT,current-user,2026\n",
    )

    response = upload(
        client,
        f"ID,Username,Year\nUNB-INVALID,invalid-user,{year}\n",
    )

    assert current_upload.status_code == 200
    assert response.status_code == 400
    assert response.data["rows"] == [
        {
            "line": 2,
            "errors": ["Year must be between 1000 and 9999."],
        }
    ]
    assert AnnualBorrowerRoster.objects.get(is_current=True).year == 2026
    assert AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower__unb_id="UNB-CURRENT",
    ).exists()
    assert not Borrower.objects.filter(unb_id="UNB-INVALID").exists()


def test_archived_and_manual_borrowers_are_not_authorized_without_list_membership(
    annual_import_client,
):
    client, _ = annual_import_client
    manual = Borrower.objects.create(
        unb_id="UNB-MANUAL",
        first_name="Manual",
        is_manual_enrollment=True,
    )
    response = client.get("/api/borrowers/")

    assert response.status_code == 200
    row = response.data["results"][0]
    assert row["borrower_id"] == manual.pk
    assert row["eligibility_status"] == "ineligible"
    assert not AnnualBorrowerRosterEntry.objects.filter(borrower=manual).exists()


@pytest.mark.parametrize("role", ["FACULTY"])
def test_annual_import_rejects_unauthorized_roles(db, role):
    user = get_user_model().objects.create_user(
        username=f"annual-import-{role.lower()}",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user=user)

    response = upload(client, "ID,Username,Year\nUNB-1,user,2026\n")

    assert response.status_code == 403
    assert AnnualBorrowerRoster.objects.count() == 0


def test_annual_import_requires_authentication():
    response = upload(
        APIClient(),
        "ID,Username,Year\nUNB-1,user,2026\n",
    )

    assert response.status_code == 403
