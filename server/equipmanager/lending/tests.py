from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.test import override_settings
from openpyxl import load_workbook
from rest_framework.test import APIClient

from inventory.models import Asset, Category, EquipmentType

from .models import (
    AnnualBorrowerRoster,
    AnnualBorrowerRosterEntry,
    Borrower,
    DamageFlag,
    Loan,
    borrower_display_name,
)
from .services import borrower_restriction_status


@pytest.fixture
def borrower_client(db):
    user = get_user_model().objects.create_user(
        username="shop-tech",
        role="TECHNICIAN",
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def create_borrower(*, unb_id, first_name="Ada", last_name="Lovelace", **kwargs):
    return Borrower.objects.create(
        unb_id=unb_id,
        first_name=first_name,
        last_name=last_name,
        **kwargs,
    )


def test_borrower_save_trims_names_and_unb_id(db):
    borrower = create_borrower(
        unb_id="  UNB-001  ",
        first_name="  Ada ",
        last_name=" Lovelace  ",
    )

    assert borrower.unb_id == "UNB-001"
    assert borrower.first_name == "Ada"
    assert borrower.last_name == "Lovelace"


@pytest.mark.parametrize(
    ("first_name", "unb_id"),
    [
        (" ", "UNB-001"),
        ("Ada", "  "),
    ],
)
def test_borrower_database_constraints_reject_blank_required_strings(
    db, first_name, unb_id
):
    with pytest.raises(IntegrityError), transaction.atomic():
        Borrower.objects.bulk_create(
            [Borrower(first_name=first_name, unb_id=unb_id)]
        )


def test_borrower_unb_id_is_unique(db):
    create_borrower(unb_id="UNB-001")

    with pytest.raises(IntegrityError), transaction.atomic():
        create_borrower(unb_id="UNB-001")


def test_borrower_list_requires_authentication():
    response = APIClient().get("/api/borrowers/")

    assert response.status_code == 403


@pytest.mark.parametrize("role", ["TECHNICIAN", "ADMINISTRATOR"])
def test_borrower_list_allows_technicians_and_administrators(db, role):
    user = get_user_model().objects.create_user(
        username=f"borrower-view-{role.lower()}",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get("/api/borrowers/")

    assert response.status_code == 200


def test_borrower_list_denies_faculty(db):
    user = get_user_model().objects.create_user(
        username="borrower-view-faculty",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get("/api/borrowers/")

    assert response.status_code == 403


@pytest.mark.parametrize("method", ["put", "patch", "delete"])
def test_borrower_list_rejects_unsupported_methods(borrower_client, method):
    response = getattr(borrower_client, method)("/api/borrowers/", {}, format="json")

    assert response.status_code == 405


def test_borrower_list_returns_documented_identity_fields(borrower_client):
    borrower = create_borrower(unb_id="UNB-001")

    response = borrower_client.get("/api/borrowers/")

    assert response.status_code == 200
    assert response.data["count"] == 1
    assert response.data["next"] is None
    assert response.data["previous"] is None
    assert response.data["results"] == [
        {
            "borrower_id": borrower.borrower_id,
            "unb_id": "UNB-001",
            "display_name": "Ada Lovelace",
            "first_name": "Ada",
            "last_name": "Lovelace",
            "username": "",
            "active_loans_count": 0,
            "eligibility_status": "ineligible",
            "standing": "good_standing",
        }
    ]


@pytest.mark.parametrize(
    "search",
    [
        "  unb-001 ",
        " ADA ",
        " lovelace ",
        "  aDa lOvElAcE ",
    ],
)
def test_borrower_search_matches_id_and_names_case_insensitively(
    borrower_client, search
):
    create_borrower(unb_id="UNB-001")
    create_borrower(
        unb_id="UNB-002",
        first_name="Grace",
        last_name="Hopper",
    )

    response = borrower_client.get("/api/borrowers/", {"search": search})

    assert response.status_code == 200
    assert [row["unb_id"] for row in response.data["results"]] == ["UNB-001"]


def test_borrower_display_name_precedence_and_search(borrower_client):
    create_borrower(
        unb_id="UNB-DISPLAY",
        first_name="Legacy",
        last_name="Name",
        display_name="Ana María van der Meer",
    )

    response = borrower_client.get(
        "/api/borrowers/", {"search": "ana maría van der"}
    )

    assert response.status_code == 200
    assert response.data["results"][0]["display_name"] == "Ana María van der Meer"


def test_borrower_display_name_falls_back_to_existing_names_then_username(
    borrower_client,
):
    named = create_borrower(
        unb_id="UNB-LEGACY-NAME",
        first_name="Grace",
        last_name="Hopper",
    )
    imported = create_borrower(
        unb_id="UNB-USERNAME",
        first_name="",
        last_name="",
        is_manual_enrollment=False,
    )
    technician = get_user_model().objects.create_user(
        username="display-name-fallback-importer",
        role="TECHNICIAN",
    )
    roster = AnnualBorrowerRoster.objects.create(year=2026, imported_by=technician)
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=roster,
        borrower=imported,
        username="imported-login",
    )

    response = borrower_client.get("/api/borrowers/")
    rows = {row["unb_id"]: row for row in response.data["results"]}

    assert rows["UNB-LEGACY-NAME"]["display_name"] == "Grace Hopper"
    assert rows["UNB-USERNAME"]["display_name"] == "imported-login"
    assert borrower_display_name(named) == "Grace Hopper"
    assert borrower_display_name(imported) == "imported-login"


def test_new_borrower_name_api_preserves_first_name_compatibility(borrower_client):
    response = borrower_client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-MULTIPART",
            "display_name": "Ana María van der Meer",
        },
        format="json",
    )

    assert response.status_code == 201
    borrower = Borrower.objects.get(unb_id="UNB-MULTIPART")
    assert response.data["display_name"] == "Ana María van der Meer"
    assert response.data["first_name"] == "Ana María van der Meer"
    assert response.data["last_name"] == ""
    assert borrower.display_name == "Ana María van der Meer"
    assert borrower.first_name == "Ana María van der Meer"
    assert borrower.last_name == ""


def test_editing_display_name_preserves_existing_first_and_last_names(
    borrower_client,
):
    borrower = create_borrower(
        unb_id="UNB-EDIT-DISPLAY",
        first_name="Ada",
        last_name="Lovelace",
    )

    response = borrower_client.patch(
        f"/api/borrowers/{borrower.pk}/",
        {"display_name": "Augusta Ada King, Countess of Lovelace"},
        format="json",
    )

    assert response.status_code == 200
    borrower.refresh_from_db()
    assert borrower.display_name == "Augusta Ada King, Countess of Lovelace"
    assert (borrower.first_name, borrower.last_name) == ("Ada", "Lovelace")
    assert response.data["display_name"] == borrower.display_name


def test_borrower_list_excludes_soft_deleted_records(borrower_client):
    create_borrower(unb_id="UNB-ACTIVE")
    create_borrower(unb_id="UNB-DELETED", is_deleted=True)

    response = borrower_client.get("/api/borrowers/")

    assert response.status_code == 200
    assert response.data["count"] == 1
    assert [row["unb_id"] for row in response.data["results"]] == ["UNB-ACTIVE"]


def test_borrower_search_returns_empty_when_no_record_matches(borrower_client):
    create_borrower(unb_id="UNB-001")

    response = borrower_client.get("/api/borrowers/", {"search": "missing"})

    assert response.status_code == 200
    assert response.data["count"] == 0
    assert response.data["results"] == []


def test_borrower_list_paginates_twenty_records_per_page(borrower_client):
    Borrower.objects.bulk_create(
        [
            Borrower(
                unb_id=f"UNB-{index:03d}",
                first_name=f"Borrower {index}",
            )
            for index in range(1, 23)
        ]
    )

    first_page = borrower_client.get("/api/borrowers/")
    second_page = borrower_client.get("/api/borrowers/?page=2")

    assert first_page.status_code == 200
    assert first_page.data["count"] == 22
    assert len(first_page.data["results"]) == 20
    assert first_page.data["next"] is not None
    assert first_page.data["previous"] is None
    assert second_page.status_code == 200
    assert len(second_page.data["results"]) == 2
    assert second_page.data["next"] is None
    assert second_page.data["previous"] is not None


@pytest.fixture
def loan_data(db):
    today = date(2026, 11, 13)
    category = Category.objects.create(name="Electronics")
    equipment_type = EquipmentType.objects.create(category=category, name="Test instruments")
    borrower = create_borrower(unb_id="UNB-LOAN", first_name="Ada", last_name="Lovelace")
    loans = []
    for index, (offset, condition, asset_status) in enumerate([
        (-1, None, Asset.Status.ON_LOAN),
        (0, None, Asset.Status.ON_LOAN),
        (1, None, Asset.Status.ON_LOAN),
        (-2, "Intact", Asset.Status.AVAILABLE),
        (-3, "Damaged", Asset.Status.UNDER_MAINTENANCE),
        (-4, "Intact", Asset.Status.RETIRED),
    ]):
        asset = Asset.objects.create(
            type=equipment_type, asset_identifier=f"SHOP-{index}",
            name=f"Oscilloscope {index}", status=asset_status,
        )
        loans.append(Loan.objects.create(
            asset=asset, borrower=borrower, checkout_date=today - timedelta(days=10),
            expected_return_date=today + timedelta(days=offset),
            actual_return_date=today if condition else None, return_condition=condition,
        ))
    with patch("lending.views.timezone.localdate", return_value=today):
        yield SimpleNamespace(today=today, borrower=borrower, loans=loans)


def loan_ids(response):
    assert response.status_code == 200
    return [row["loan_id"] for row in response.data]


@pytest.fixture
def borrower_filter_records(borrower_client):
    today = date(2026, 11, 30)
    reviewer = get_user_model().objects.create_user(
        username="borrower-filter-reviewer",
        role="TECHNICIAN",
    )
    category = Category.objects.create(name="Borrower filters")
    equipment_type = EquipmentType.objects.create(
        category=category,
        name="Filter test equipment",
    )
    damage_asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="FILTER-DAMAGE",
        name="Filter damage test asset",
    )
    roster = AnnualBorrowerRoster.objects.create(
        year=2026,
        imported_by=reviewer,
    )

    borrowers = {
        "good": create_borrower(unb_id="FILTER-GOOD", first_name="Ada"),
        "first_warning": create_borrower(
            unb_id="FILTER-FIRST",
            first_name="Grace",
            last_name="Hopper",
        ),
        "final_warning": create_borrower(
            unb_id="FILTER-FINAL",
            first_name="Katherine",
            last_name="Johnson",
        ),
        "restricted": create_borrower(
            unb_id="FILTER-RESTRICTED",
            first_name="Dorothy",
            last_name="Vaughan",
        ),
        "overdue": create_borrower(
            unb_id="FILTER-OVERDUE",
            first_name="Mary",
            last_name="Jackson",
        ),
        "unauthorized": create_borrower(
            unb_id="FILTER-UNAUTHORIZED",
            first_name="Annie",
            last_name="Easley",
        ),
    }

    for key, borrower in borrowers.items():
        if key != "unauthorized":
            AnnualBorrowerRosterEntry.objects.create(
                annual_roster=roster,
                borrower=borrower,
                username=f"{key}_user",
            )

    for key, count in (("first_warning", 1), ("final_warning", 2), ("restricted", 3)):
        for index in range(count):
            DamageFlag.objects.create(
                borrower=borrowers[key],
                asset=damage_asset,
                incident_date=today - timedelta(days=index + 1),
                reason=f"Reviewed test incident {index + 1}",
                reviewed_by=reviewer,
                reviewed_at=datetime.now(UTC),
            )

    open_asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="FILTER-OPEN",
        name="Open loan test asset",
    )
    returned_asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="FILTER-RETURNED",
        name="Returned loan test asset",
    )
    Loan.objects.create(
        asset=open_asset,
        borrower=borrowers["good"],
        checkout_date=today - timedelta(days=2),
        expected_return_date=today + timedelta(days=2),
    )
    Loan.objects.create(
        asset=returned_asset,
        borrower=borrowers["good"],
        checkout_date=today - timedelta(days=5),
        expected_return_date=today - timedelta(days=3),
        actual_return_date=today - timedelta(days=3),
        return_condition="Intact",
    )

    overdue_asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="FILTER-OVERDUE-LOAN",
        name="Overdue loan test asset",
    )
    Loan.objects.create(
        asset=overdue_asset,
        borrower=borrowers["overdue"],
        checkout_date=today - timedelta(days=5),
        expected_return_date=today - timedelta(days=1),
    )

    return {"today": today, "reviewer": reviewer, "roster": roster, **borrowers}


def test_borrower_list_counts_only_open_loans_and_reports_overdue_status(
    borrower_client, loan_data
):
    response = borrower_client.get("/api/borrowers/")

    assert response.status_code == 200
    borrower_row = response.data["results"][0]
    assert borrower_row["active_loans_count"] == 3
    assert borrower_row["eligibility_status"] == "ineligible"
    assert borrower_row["standing"] == "overdue"


@pytest.mark.parametrize(
    ("damage_count", "eligibility_status", "standing"),
    [
        (1, "eligible", "first_warning"),
        (2, "eligible", "final_warning"),
        (3, "ineligible", "restricted"),
    ],
)
def test_borrower_list_reports_reviewed_damage_status(
    borrower_client, db, damage_count, eligibility_status, standing
):
    category = Category.objects.create(name="Borrower status")
    equipment_type = EquipmentType.objects.create(category=category, name="Test equipment")
    asset = Asset.objects.create(
        type=equipment_type,
        asset_identifier="BORROWER-STATUS",
        name="Test equipment",
    )
    borrower = create_borrower(unb_id="UNB-STATUS")
    reviewer = get_user_model().objects.create_user(
        username="borrower-status-reviewer",
        role="TECHNICIAN",
    )
    roster = AnnualBorrowerRoster.objects.create(
        year=2026,
        imported_by=reviewer,
    )
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=roster,
        borrower=borrower,
        username="ada",
    )
    for index in range(damage_count):
        DamageFlag.objects.create(
            borrower=borrower,
            asset=asset,
            incident_date=date(2026, 1, index + 1),
            reason=f"Reviewed incident {index + 1}",
            reviewed_by=reviewer,
            reviewed_at=datetime.now(UTC),
        )

    response = borrower_client.get("/api/borrowers/")

    assert response.status_code == 200
    borrower_row = response.data["results"][0]
    assert borrower_row["active_loans_count"] == 0
    assert borrower_row["eligibility_status"] == eligibility_status
    assert borrower_row["standing"] == standing


@pytest.mark.parametrize(
    "unknown_field",
    ["unresolved_damage_flag_count", "has_overdue_loan", "is_annual_authorized"],
)
def test_borrower_restriction_status_is_unavailable_for_unknown_inputs(unknown_field):
    values = {
        "unresolved_damage_flag_count": 0,
        "has_overdue_loan": False,
        "is_annual_authorized": True,
    }
    values[unknown_field] = None

    summary = borrower_restriction_status(**values)

    assert summary["eligibility_status"] == "unavailable"
    if unknown_field != "is_annual_authorized":
        assert summary["standing"] == "not_available"


@pytest.mark.parametrize(
    ("unresolved_damage_flag_count", "has_overdue_loan", "is_annual_authorized"),
    [
        (None, True, True),
        (3, None, True),
        (0, False, False),
    ],
)
def test_known_restriction_takes_precedence_over_unknown_eligibility_input(
    unresolved_damage_flag_count, has_overdue_loan, is_annual_authorized
):
    summary = borrower_restriction_status(
        unresolved_damage_flag_count=unresolved_damage_flag_count,
        has_overdue_loan=has_overdue_loan,
        is_annual_authorized=is_annual_authorized,
    )

    assert summary["eligibility_status"] == "ineligible"
    if has_overdue_loan is True:
        assert summary["standing"] == "overdue"


@pytest.mark.parametrize(
    ("params", "expected_keys"),
    [
        (
            {"eligibility_status": "eligible"},
            {"good", "first_warning", "final_warning"},
        ),
        (
            {"eligibility_status": "ineligible"},
            {"restricted", "overdue", "unauthorized"},
        ),
        ({"eligibility_status": "unavailable"}, set()),
        (
            {"standing": "good_standing"},
            {"good", "unauthorized"},
        ),
        ({"standing": "first_warning"}, {"first_warning"}),
        ({"standing": "final_warning"}, {"final_warning"}),
        ({"standing": "restricted"}, {"restricted"}),
        ({"standing": "overdue"}, {"overdue"}),
        ({"active_loans": "has_loans"}, {"good", "overdue"}),
        (
            {"active_loans": "no_loans"},
            {"first_warning", "final_warning", "restricted", "unauthorized"},
        ),
    ],
)
def test_borrower_list_applies_individual_filters(
    borrower_client, borrower_filter_records, params, expected_keys
):
    with patch(
        "lending.views.timezone.localdate",
        return_value=borrower_filter_records["today"],
    ):
        response = borrower_client.get("/api/borrowers/", params)

    assert response.status_code == 200
    expected_ids = {
        borrower_filter_records[key].unb_id for key in expected_keys
    }
    assert {row["unb_id"] for row in response.data["results"]} == expected_ids
    assert response.data["count"] == len(expected_ids)


def test_borrower_filters_match_serialized_status_values(
    borrower_client, borrower_filter_records
):
    with patch(
        "lending.views.timezone.localdate",
        return_value=borrower_filter_records["today"],
    ):
        all_rows = borrower_client.get("/api/borrowers/").data["results"]
        filters = (
            ("eligibility_status", ("eligible", "ineligible", "unavailable")),
            (
                "standing",
                (
                    "good_standing",
                    "first_warning",
                    "final_warning",
                    "restricted",
                    "overdue",
                ),
            ),
            ("active_loans", ("has_loans", "no_loans")),
        )

        for parameter, values in filters:
            for value in values:
                if parameter == "active_loans":
                    expected = {
                        row["unb_id"]
                        for row in all_rows
                        if (row["active_loans_count"] > 0) == (value == "has_loans")
                    }
                else:
                    expected = {
                        row["unb_id"] for row in all_rows if row[parameter] == value
                    }
                filtered = borrower_client.get(
                    "/api/borrowers/", {parameter: value}
                )

                assert filtered.status_code == 200
                assert {row["unb_id"] for row in filtered.data["results"]} == expected


def test_borrower_list_combines_search_and_filters(
    borrower_client, borrower_filter_records
):
    with patch(
        "lending.views.timezone.localdate",
        return_value=borrower_filter_records["today"],
    ):
        response = borrower_client.get(
            "/api/borrowers/",
            {
                "search": "first_warning_user",
                "eligibility_status": "eligible",
                "standing": "first_warning",
                "active_loans": "no_loans",
            },
        )

    assert response.status_code == 200
    assert response.data["count"] == 1
    assert [row["unb_id"] for row in response.data["results"]] == ["FILTER-FIRST"]


@pytest.mark.parametrize(
    ("parameter", "value"),
    [
        ("eligibility_status", "pending"),
        ("standing", "warning"),
        ("active_loans", "active"),
    ],
)
def test_borrower_list_rejects_invalid_filters(
    borrower_client, parameter, value
):
    response = borrower_client.get("/api/borrowers/", {parameter: value})

    assert response.status_code == 400
    assert parameter in response.data


def test_borrower_list_paginates_after_filters(
    borrower_client, borrower_filter_records
):
    borrowers = [
        create_borrower(
            unb_id=f"PAGE-{index:03d}",
            first_name=f"Pageable Borrower {index:02d}",
        )
        for index in range(22)
    ]
    AnnualBorrowerRosterEntry.objects.bulk_create(
        [
            AnnualBorrowerRosterEntry(
                annual_roster=borrower_filter_records["roster"],
                borrower=borrower,
                username=f"pageable_{index}",
            )
            for index, borrower in enumerate(borrowers)
        ]
    )

    with patch(
        "lending.views.timezone.localdate",
        return_value=borrower_filter_records["today"],
    ):
        response = borrower_client.get(
            "/api/borrowers/",
            {
                "page": 2,
                "search": "Pageable",
                "eligibility_status": "eligible",
                "standing": "good_standing",
                "active_loans": "no_loans",
            },
        )

    assert response.status_code == 200
    assert response.data["count"] == 22
    assert response.data["next"] is None
    assert response.data["previous"] is not None
    assert len(response.data["results"]) == 2


def test_created_and_updated_borrowers_are_filtered_by_current_values(
    borrower_client,
):
    created = borrower_client.post(
        "/api/borrowers/",
        {
            "unb_id": "FILTER-MANUAL",
            "first_name": "Created",
            "last_name": "Borrower",
        },
        format="json",
    )

    assert created.status_code == 201
    assert created.data["eligibility_status"] == "ineligible"
    ineligible = borrower_client.get(
        "/api/borrowers/", {"eligibility_status": "ineligible"}
    )
    unavailable = borrower_client.get(
        "/api/borrowers/", {"eligibility_status": "unavailable"}
    )
    assert "FILTER-MANUAL" in {row["unb_id"] for row in ineligible.data["results"]}
    assert "FILTER-MANUAL" not in {row["unb_id"] for row in unavailable.data["results"]}

    updated = borrower_client.patch(
        f"/api/borrowers/{created.data['borrower_id']}/",
        {"first_name": "Renamed"},
        format="json",
    )

    assert updated.status_code == 200
    assert updated.data["first_name"] == "Renamed"
    old_search = borrower_client.get(
        "/api/borrowers/",
        {"search": "Created", "eligibility_status": "ineligible"},
    )
    new_search = borrower_client.get(
        "/api/borrowers/",
        {"search": "Renamed", "eligibility_status": "ineligible"},
    )
    assert old_search.data["count"] == 0
    assert [row["unb_id"] for row in new_search.data["results"]] == [
        "FILTER-MANUAL"
    ]


def test_borrower_detail_status_and_open_loan_count_match_borrower_list(
    borrower_client, borrower_filter_records
):
    with patch(
        "lending.views.timezone.localdate",
        return_value=borrower_filter_records["today"],
    ):
        list_response = borrower_client.get("/api/borrowers/")

    assert list_response.status_code == 200
    list_rows = {
        row["unb_id"]: row for row in list_response.data["results"]
    }

    for key in (
        "good",
        "first_warning",
        "final_warning",
        "restricted",
        "overdue",
        "unauthorized",
    ):
        borrower = borrower_filter_records[key]
        with patch(
            "lending.views.timezone.localdate",
            return_value=borrower_filter_records["today"],
        ):
            detail = borrower_client.get(f"/api/borrowers/{borrower.borrower_id}/")
        list_row = list_rows[borrower.unb_id]

        assert detail.status_code == 200
        assert detail.data["eligibility_status"] == list_row["eligibility_status"]
        assert detail.data["standing"] == list_row["standing"]
        assert detail.data["active_loans_count"] == list_row["active_loans_count"]

    assert {
        key: list_rows[borrower_filter_records[key].unb_id]["eligibility_status"]
        for key in (
            "good",
            "first_warning",
            "final_warning",
            "restricted",
            "overdue",
            "unauthorized",
        )
    } == {
        "good": "eligible",
        "first_warning": "eligible",
        "final_warning": "eligible",
        "restricted": "ineligible",
        "overdue": "ineligible",
        "unauthorized": "ineligible",
    }

    assert list_rows["FILTER-GOOD"]["active_loans_count"] == 1


@pytest.mark.parametrize("role", ["TECHNICIAN", "ADMINISTRATOR"])
def test_loan_roles_allowed(db, role):
    user = get_user_model().objects.create_user(username="loan-reader", role=role)
    client = APIClient()
    client.force_login(user)
    response = client.get("/api/loans/")
    assert response.status_code == 200
    assert response.data == []


def test_loan_anonymous_denied():
    assert APIClient().get("/api/loans/").status_code == 403


@pytest.mark.parametrize("role,active", [("FACULTY", True), ("UNKNOWN", True), ("TECHNICIAN", False)])
def test_loan_disallowed_users(db, role, active):
    client = APIClient()
    client.force_authenticate(user=SimpleNamespace(is_authenticated=True, is_active=active, role=role))
    assert client.get("/api/loans/").status_code == 403


def test_loan_exact_response_and_all_statuses(borrower_client, loan_data):
    response = borrower_client.get("/api/loans/")
    assert loan_ids(response) == [loan.pk for loan in loan_data.loans]
    loan = loan_data.loans[0]
    assert response.data[0] == {
        "loan_id": loan.pk, "asset_id": loan.asset_id,
        "asset_identifier": "SHOP-0",
        "equipment_name": "Oscilloscope 0", "borrower_id": loan.borrower_id,
        "borrower_unb_id": "UNB-LOAN",
        "borrower_name": "Ada Lovelace", "checkout_date": "2026-11-03",
        "expected_return_date": "2026-11-12", "actual_return_date": None,
        "return_condition": None, "status": "overdue",
    }
    assert [row["status"] for row in response.data] == [
        "overdue", "on_loan", "on_loan", "returned", "returned", "returned"
    ]
    assert response.data[3]["actual_return_date"] == "2026-11-13"
    assert response.data[3]["return_condition"] == "Intact"
    assert response.data[4]["return_condition"] == "Damaged"


def test_loan_borrower_filter_returns_all_selected_borrower_history(
    borrower_client, loan_data
):
    response = borrower_client.get(
        "/api/loans/",
        {"borrower_unb_id": loan_data.borrower.unb_id},
    )

    assert response.status_code == 200
    assert loan_ids(response) == [loan.pk for loan in loan_data.loans]
    assert {row["status"] for row in response.data} == {
        "overdue",
        "on_loan",
        "returned",
    }


def test_loan_asset_filter_returns_exact_asset_history(borrower_client, loan_data):
    selected_loan = loan_data.loans[3]
    previous_loan = Loan.objects.create(
        asset=selected_loan.asset,
        borrower=loan_data.borrower,
        checkout_date=loan_data.today - timedelta(days=20),
        expected_return_date=loan_data.today - timedelta(days=18),
        actual_return_date=loan_data.today - timedelta(days=18),
        return_condition="Intact",
    )

    response = borrower_client.get(
        "/api/loans/",
        {"asset_id": selected_loan.asset_id},
    )

    assert response.status_code == 200
    assert loan_ids(response) == [selected_loan.pk, previous_loan.pk]


def test_loan_borrower_filter_does_not_match_partial_unb_id(
    borrower_client, loan_data
):
    other_borrower = create_borrower(
        unb_id=f"{loan_data.borrower.unb_id}-EXTRA",
        first_name="Grace",
        last_name="Hopper",
    )
    other_asset = Asset.objects.create(
        type=loan_data.loans[0].asset.type,
        name="Other instrument",
        asset_identifier="OTHER-LOAN",
    )
    other_loan = Loan.objects.create(
        asset=other_asset,
        borrower=other_borrower,
        checkout_date=loan_data.today,
        expected_return_date=loan_data.today,
    )

    response = borrower_client.get(
        "/api/loans/",
        {"borrower_unb_id": loan_data.borrower.unb_id},
    )

    assert response.status_code == 200
    assert loan_ids(response) == [loan.pk for loan in loan_data.loans]
    assert other_loan.pk not in loan_ids(response)


def test_loan_borrower_filter_excludes_unrelated_equipment_name_matches(
    borrower_client, loan_data
):
    other_borrower = create_borrower(
        unb_id="UNB-OTHER",
        first_name="Grace",
        last_name="Hopper",
    )
    matching_asset = Asset.objects.create(
        type=loan_data.loans[0].asset.type,
        name=f"{loan_data.borrower.unb_id} meter",
        asset_identifier="OTHER-MATCH",
    )
    unrelated_loan = Loan.objects.create(
        asset=matching_asset,
        borrower=other_borrower,
        checkout_date=loan_data.today,
        expected_return_date=loan_data.today,
    )

    response = borrower_client.get(
        "/api/loans/",
        {"borrower_unb_id": loan_data.borrower.unb_id},
    )

    assert response.status_code == 200
    assert loan_ids(response) == [loan.pk for loan in loan_data.loans]
    assert unrelated_loan.pk not in loan_ids(response)


def test_loan_borrower_filter_combines_with_existing_filters(
    borrower_client, loan_data
):
    response = borrower_client.get(
        "/api/loans/",
        {
            "borrower_unb_id": loan_data.borrower.unb_id,
            "status": "returned",
            "asset_status": "available",
            "search": "SHOP-3",
        },
    )

    assert response.status_code == 200
    assert loan_ids(response) == [loan_data.loans[3].pk]


def test_loan_name_without_last_name(borrower_client, loan_data):
    loan_data.borrower.last_name = ""
    loan_data.borrower.save()
    assert borrower_client.get("/api/loans/").data[0]["borrower_name"] == "Ada"


@pytest.mark.parametrize("status,indices", [
    ("on_loan", [0, 1, 2]), ("overdue", [0]), ("returned", [3, 4, 5]),
])
def test_loan_status_filters(borrower_client, loan_data, status, indices):
    response = borrower_client.get("/api/loans/", {"status": status})
    assert loan_ids(response) == [loan_data.loans[i].pk for i in indices]


@pytest.mark.parametrize("search", [
    "  aDA  ", "LOVElaCe", " ada lovelace ", "unb-loan", "OSCILLOSCOPE", "  shop-0  ",
])
def test_loan_search(borrower_client, loan_data, search):
    # An unrelated loan proves search restricts results rather than just returning all.
    other = create_borrower(unb_id="OTHER", first_name="Grace", last_name="Hopper")
    asset = Asset.objects.create(type=loan_data.loans[0].asset.type, name="Drill", asset_identifier="DRILL")
    Loan.objects.create(asset=asset, borrower=other, checkout_date=loan_data.today,
                        expected_return_date=loan_data.today)
    response = borrower_client.get("/api/loans/", {"search": search})
    expected = loan_data.loans[:1] if "shop-0" in search else loan_data.loans
    assert loan_ids(response) == [loan.pk for loan in expected]


@pytest.mark.parametrize("search", ["", "   ", "no-match"])
def test_loan_empty_and_missing_search(borrower_client, loan_data, search):
    response = borrower_client.get("/api/loans/", {"search": search})
    assert len(loan_ids(response)) == (0 if search == "no-match" else 6)


@pytest.mark.parametrize("params,indices", [
    ({"expected_return_from": "2026-11-13"}, [1, 2]),
    ({"expected_return_to": "2026-11-12"}, [0, 3, 4, 5]),
    ({"expected_return_from": "2026-11-12", "expected_return_to": "2026-11-13"}, [0, 1]),
    ({"expected_return_from": "2026-11-13", "expected_return_to": "2026-11-13"}, [1]),
    ({"asset_status": "on_loan"}, [0, 1, 2]),
    ({"asset_status": "available"}, [3]),
    ({"asset_status": "under_maintenance"}, [4]),
    ({"asset_status": "retired"}, [5]),
    ({"search": "SHOP-0", "status": "on_loan"}, [0]),
    ({"search": "SHOP-0", "status": "returned"}, []),
    ({"status": "overdue", "search": "aDa lovelace", "asset_status": "on_loan",
      "expected_return_from": "2026-11-12", "expected_return_to": "2026-11-12"}, [0]),
])
def test_loan_combined_and_individual_filters(borrower_client, loan_data, params, indices):
    assert loan_ids(borrower_client.get("/api/loans/", params)) == [loan_data.loans[i].pk for i in indices]


@pytest.mark.parametrize("params,field", [
    ({"status": "active"}, "status"), ({"status": ""}, "status"),
    ({"asset_status": "overdue"}, "asset_status"),
    ({"asset_status": "unknown"}, "asset_status"),
    ({"asset_id": "not-an-integer"}, "asset_id"),
    ({"asset_id": "0"}, "asset_id"),
    ({"borrower_unb_id": ""}, "borrower_unb_id"),
    ({"expected_return_from": "not-a-date"}, "expected_return_from"),
    ({"expected_return_to": "2026-02-30"}, "expected_return_to"),
    ({"expected_return_from": "2026-11-14", "expected_return_to": "2026-11-13"}, "expected_return_to"),
])
def test_loan_invalid_queries(borrower_client, params, field):
    response = borrower_client.get("/api/loans/", params)
    assert response.status_code == 400
    assert field in response.data


def test_loan_history_survives_soft_deletion(borrower_client, loan_data):
    Borrower.objects.filter(pk=loan_data.borrower.pk).update(is_deleted=True)
    Asset.objects.all().update(is_deleted=True)
    EquipmentType.objects.all().update(is_deleted=True)
    Category.objects.all().update(is_deleted=True)
    response = borrower_client.get("/api/loans/", {"search": "ada"})
    assert loan_ids(response) == [loan.pk for loan in loan_data.loans]
    archived_asset_loan = loan_data.loans[0]
    exact_history = borrower_client.get(
        "/api/loans/",
        {"asset_id": archived_asset_loan.asset_id},
    )
    assert loan_ids(exact_history) == [archived_asset_loan.pk]


@pytest.mark.parametrize("method", ["put", "patch", "delete"])
def test_loan_rejects_unsupported_write_methods(borrower_client, method):
    assert getattr(borrower_client, method)("/api/loans/", {}, format="json").status_code == 405


def test_loan_get_does_not_change_records(borrower_client, loan_data):
    models = (Loan, Borrower, Asset, EquipmentType, Category)
    before = [list(model.objects.order_by("pk").values()) for model in models]
    assert borrower_client.get("/api/loans/").status_code == 200
    assert [list(model.objects.order_by("pk").values()) for model in models] == before


@pytest.mark.parametrize("changes", [
    {"expected_return_date": date(2026, 11, 2)},
    {"actual_return_date": date(2026, 11, 2), "return_condition": "Intact"},
    {"actual_return_date": date(2026, 11, 13)},
    {"return_condition": "Damaged"},
    {"actual_return_date": date(2026, 11, 13), "return_condition": "Unknown"},
    {"actual_return_date": date(2026, 11, 13), "return_condition": ""},
])
def test_loan_database_constraints(db, loan_data, changes):
    fields = {"asset": loan_data.loans[3].asset, "borrower": loan_data.borrower,
              "checkout_date": date(2026, 11, 3), "expected_return_date": date(2026, 11, 13)}
    fields.update(changes)
    with pytest.raises(IntegrityError), transaction.atomic():
        Loan.objects.create(**fields)


def test_loan_one_open_per_asset_and_multiple_history(db, loan_data):
    original = loan_data.loans[0]
    fields = {"asset": original.asset, "borrower": original.borrower,
              "checkout_date": original.checkout_date, "expected_return_date": original.expected_return_date}
    with pytest.raises(IntegrityError), transaction.atomic():
        Loan.objects.create(**fields)
    for condition in ("Intact", "Damaged"):
        Loan.objects.create(**fields, actual_return_date=loan_data.today, return_condition=condition)
    assert Loan.objects.filter(asset=original.asset).count() == 3


@pytest.mark.parametrize("related", ["asset", "borrower"])
def test_loan_protects_related_records(db, loan_data, related):
    with pytest.raises(ProtectedError):
        getattr(loan_data.loans[0], related).delete()


def test_loan_uses_configured_local_business_date(borrower_client, loan_data):
    # UTC is Nov 14, while the Shop's local date is still Nov 13.
    with (
        override_settings(TIME_ZONE="America/Moncton"),
        patch("django.utils.timezone.now", return_value=datetime(
            2026, 11, 14, 1, tzinfo=UTC
        )),
    ):
        # Temporarily restore the real localdate inside the fixture's patch.
        from django.utils.timezone import localtime

        with patch("lending.views.timezone.localdate", side_effect=lambda: localtime().date()):
            response = borrower_client.get("/api/loans/")
            assert response.data[1]["status"] == "on_loan"
            assert loan_ids(borrower_client.get("/api/loans/", {"status": "overdue"})) == [
                loan_data.loans[0].pk
            ]
@pytest.mark.parametrize("negligent_damage_flag", [False, True])
def test_borrower_detail_returns_identity_and_negligent_damage_status(
    borrower_client, negligent_damage_flag
):
    borrower = create_borrower(
        unb_id="UNB-DETAIL",
        negligent_damage_flag=negligent_damage_flag,
    )

    response = borrower_client.get(f"/api/borrowers/{borrower.borrower_id}/")

    assert response.status_code == 200
    assert response.data == {
        "borrower_id": borrower.borrower_id,
        "unb_id": "UNB-DETAIL",
        "display_name": "Ada Lovelace",
        "first_name": "Ada",
        "last_name": "Lovelace",
        "username": "",
        "active_loans_count": 0,
        "eligibility_status": "ineligible",
        "standing": "good_standing",
        "is_manual_enrollment": True,
        "negligent_damage_flag": negligent_damage_flag,
        "unresolved_damage_flag_count": 0,
        "damage_warning_level": "no_warning",
        "damage_eligible": True,
        "certifications": [],
    }


@pytest.mark.parametrize("role", ["TECHNICIAN", "ADMINISTRATOR"])
def test_borrower_detail_allows_technicians_and_administrators(db, role):
    user = get_user_model().objects.create_user(
        username=f"borrower-detail-{role.lower()}",
        role=role,
    )
    borrower = create_borrower(unb_id=f"UNB-{role}")
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(f"/api/borrowers/{borrower.borrower_id}/")

    assert response.status_code == 200


def test_borrower_detail_denies_faculty(db):
    user = get_user_model().objects.create_user(
        username="borrower-detail-faculty",
        role="FACULTY",
    )
    borrower = create_borrower(unb_id="UNB-FACULTY")
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get(f"/api/borrowers/{borrower.borrower_id}/")

    assert response.status_code == 403


def test_borrower_detail_requires_authentication(db):
    borrower = create_borrower(unb_id="UNB-UNAUTH")

    response = APIClient().get(f"/api/borrowers/{borrower.borrower_id}/")

    assert response.status_code == 403


@pytest.mark.parametrize("is_deleted", [False, True])
def test_borrower_detail_returns_not_found_for_missing_or_deleted_borrower(
    borrower_client, db, is_deleted
):
    if is_deleted:
        borrower = create_borrower(unb_id="UNB-DELETED-DETAIL", is_deleted=True)
        borrower_id = borrower.borrower_id
    else:
        borrower_id = 999999

    response = borrower_client.get(f"/api/borrowers/{borrower_id}/")

    assert response.status_code == 404


def test_borrower_detail_does_not_change_borrower_list_response(borrower_client):
    borrower = create_borrower(unb_id="UNB-LIST-DETAIL", negligent_damage_flag=True)

    response = borrower_client.get("/api/borrowers/")

    assert response.status_code == 200
    assert response.data["results"] == [
        {
            "borrower_id": borrower.borrower_id,
            "unb_id": "UNB-LIST-DETAIL",
            "display_name": "Ada Lovelace",
            "first_name": "Ada",
            "last_name": "Lovelace",
            "username": "",
            "active_loans_count": 0,
            "eligibility_status": "ineligible",
            "standing": "good_standing",
        }
    ]


def create_analytics_loan(
    *,
    asset,
    borrower,
    checkout_date,
    expected_return_date,
    actual_return_date=None,
    return_condition=None,
):
    return Loan.objects.create(
        asset=asset,
        borrower=borrower,
        checkout_date=checkout_date,
        expected_return_date=expected_return_date,
        actual_return_date=actual_return_date,
        return_condition=return_condition,
    )


def create_analytics_asset(*, inventory_type, asset_identifier, name):
    return Asset.objects.create(
        type=inventory_type,
        asset_identifier=asset_identifier,
        name=name,
    )


def test_analytics_years_and_reports_require_authentication():
    client = APIClient()

    for path in (
        "/api/analytics/years/",
        "/api/analytics/utilization/",
        "/api/analytics/borrowing/",
        "/api/analytics/borrowers/",
    ):
        assert client.get(path).status_code == 403


def test_faculty_can_view_borrowing_analytics(db):
    user = get_user_model().objects.create_user(
        username="analytics-faculty",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.get("/api/analytics/borrowing/")

    assert response.status_code == 200
    assert response.data["total_loans"] == 0


def test_analytics_years_include_checkout_years_and_current_year(
    borrower_client, monkeypatch
):
    category = Category.objects.create(name="Analytics tools")
    inventory_type = EquipmentType.objects.create(category=category, name="Meters")
    asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-YEAR",
        name="Meter",
    )
    borrower = create_borrower(unb_id="UNB-YEAR")
    create_analytics_loan(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2023, 4, 1),
        expected_return_date=date(2023, 4, 2),
        actual_return_date=date(2023, 4, 2),
        return_condition=Loan.ReturnCondition.INTACT,
    )
    monkeypatch.setattr("lending.analytics.timezone.localdate", lambda: date(2025, 1, 2))

    response = borrower_client.get("/api/analytics/years/")

    assert response.status_code == 200
    assert response.data == {"years": [2025, 2023]}


def test_borrowing_analytics_filters_by_checkout_year_and_counts_statuses(
    borrower_client, monkeypatch
):
    category = Category.objects.create(name="Borrowing analytics")
    inventory_type = EquipmentType.objects.create(category=category, name="Scales")
    asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-BORROWING",
        name="Scale",
    )
    second_active_asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-BORROWING-2",
        name="Second scale",
    )
    borrower = create_borrower(unb_id="UNB-BORROWING")
    create_analytics_loan(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2025, 1, 1),
        expected_return_date=date(2025, 1, 5),
        actual_return_date=date(2025, 1, 3),
        return_condition=Loan.ReturnCondition.INTACT,
    )
    create_analytics_loan(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2025, 1, 2),
        expected_return_date=date(2025, 1, 8),
    )
    create_analytics_loan(
        asset=second_active_asset,
        borrower=borrower,
        checkout_date=date(2025, 1, 3),
        expected_return_date=date(2025, 1, 12),
    )
    create_analytics_loan(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2024, 12, 31),
        expected_return_date=date(2025, 1, 2),
        actual_return_date=date(2025, 1, 2),
        return_condition=Loan.ReturnCondition.DAMAGED,
    )
    monkeypatch.setattr("lending.analytics.timezone.localdate", lambda: date(2025, 1, 10))

    response = borrower_client.get("/api/analytics/borrowing/", {"year": 2025})

    assert response.status_code == 200
    assert response.data == {
        "year": 2025,
        "total_loans": 3,
        "completed_loans": 1,
        "active_loans": 2,
        "overdue_loans": 1,
        "intact_returns": 1,
        "damaged_returns": 0,
    }


def test_borrower_analytics_preserves_history_and_searches_identity(
    borrower_client, monkeypatch
):
    category = Category.objects.create(name="Borrower analytics")
    inventory_type = EquipmentType.objects.create(category=category, name="Probes")
    asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-BORROWER",
        name="Probe",
    )
    borrower = create_borrower(
        unb_id="UNB-HISTORICAL",
        first_name="Grace",
        last_name="Hopper",
        is_deleted=True,
    )
    create_analytics_loan(
        asset=asset,
        borrower=borrower,
        checkout_date=date(2024, 2, 1),
        expected_return_date=date(2024, 2, 6),
        actual_return_date=date(2024, 2, 5),
        return_condition=Loan.ReturnCondition.DAMAGED,
    )
    monkeypatch.setattr("lending.analytics.timezone.localdate", lambda: date(2025, 1, 10))

    response = borrower_client.get(
        "/api/analytics/borrowers/",
        {"year": 2024, "search": "unb-historical"},
    )

    assert response.status_code == 200
    assert response.data["results"] == [
        {
            "borrower_id": borrower.borrower_id,
            "unb_id": "UNB-HISTORICAL",
            "display_name": "Grace Hopper",
            "first_name": "Grace",
            "last_name": "Hopper",
            "total_loans": 1,
            "completed_loans": 1,
            "active_loans": 0,
            "overdue_loans": 0,
            "damaged_returns": 1,
        }
    ]


def test_utilization_analytics_counts_frequency_and_duration(borrower_client, monkeypatch):
    category = Category.objects.create(name="Utilization analytics")
    inventory_type = EquipmentType.objects.create(category=category, name="Calipers")
    frequent_asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-FREQUENT",
        name="Frequently borrowed caliper",
    )
    rarely_used_asset = create_analytics_asset(
        inventory_type=inventory_type,
        asset_identifier="ANALYTICS-RARE",
        name="Rarely borrowed caliper",
    )
    borrower = create_borrower(unb_id="UNB-UTILIZATION")
    create_analytics_loan(
        asset=frequent_asset,
        borrower=borrower,
        checkout_date=date(2025, 1, 1),
        expected_return_date=date(2025, 1, 10),
        actual_return_date=date(2025, 1, 4),
        return_condition=Loan.ReturnCondition.INTACT,
    )
    create_analytics_loan(
        asset=frequent_asset,
        borrower=borrower,
        checkout_date=date(2025, 1, 5),
        expected_return_date=date(2025, 1, 12),
    )
    create_analytics_loan(
        asset=rarely_used_asset,
        borrower=borrower,
        checkout_date=date(2024, 12, 30),
        expected_return_date=date(2025, 1, 3),
        actual_return_date=date(2025, 1, 2),
        return_condition=Loan.ReturnCondition.DAMAGED,
    )
    monkeypatch.setattr("lending.analytics.timezone.localdate", lambda: date(2025, 1, 10))

    response = borrower_client.get("/api/analytics/utilization/", {"year": 2025})

    assert response.status_code == 200
    assert response.data["results"][0]["asset_id"] == frequent_asset.asset_id
    assert response.data["results"][0]["loan_count"] == 2
    assert response.data["results"][0]["total_loan_days"] == 8
    assert response.data["results"][0]["average_loan_days"] == 4
    assert response.data["results"][1]["asset_id"] == rarely_used_asset.asset_id
    assert response.data["results"][1]["loan_count"] == 0


@pytest.mark.parametrize(
    ("path", "params", "expected_filename"),
    [
        ("/api/analytics/utilization/", {"export": "xlsx"}, "equipment-utilization.xlsx"),
        ("/api/analytics/borrowing/", {"year": 2024, "export": "xlsx"}, "borrowing-activity.xlsx"),
        ("/api/analytics/borrowers/", {"search": "Ada", "export": "xlsx"}, "borrower-activity.xlsx"),
    ],
)
def test_lending_analytics_exports_excel(borrower_client, path, params, expected_filename):
    response = borrower_client.get(path, params)

    assert response.status_code == 200
    assert response["Content-Type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert expected_filename in response["Content-Disposition"]
    workbook = load_workbook(BytesIO(response.content), read_only=True)
    assert next(iter(workbook.active.values))


def test_borrower_activity_export_uses_effective_display_names(borrower_client):
    imported = create_borrower(
        unb_id="UNB-IMPORTED-EXPORT",
        first_name="",
        last_name="",
        is_manual_enrollment=False,
    )
    create_borrower(
        unb_id="UNB-EDITED-EXPORT",
        first_name="Old",
        last_name="Name",
        display_name="Updated Display Name",
    )
    create_borrower(
        unb_id="UNB-LEGACY-EXPORT",
        first_name="Grace",
        last_name="Hopper",
    )
    technician = get_user_model().objects.get(username="shop-tech")
    roster = AnnualBorrowerRoster.objects.create(
        year=2026,
        imported_by=technician,
    )
    AnnualBorrowerRosterEntry.objects.create(
        annual_roster=roster,
        borrower=imported,
        username="imported-login",
    )

    response = borrower_client.get("/api/analytics/borrowers/", {"export": "xlsx"})

    assert response.status_code == 200
    workbook = load_workbook(BytesIO(response.content), read_only=True)
    rows = list(workbook.active.values)
    assert rows[0][2] == "Borrower Name"
    names_by_unb_id = {row[1]: row[2] for row in rows[1:]}
    assert names_by_unb_id == {
        "UNB-IMPORTED-EXPORT": "imported-login",
        "UNB-EDITED-EXPORT": "Updated Display Name",
        "UNB-LEGACY-EXPORT": "Grace Hopper",
    }


def test_borrower_detail_patch_updates_first_name(borrower_client):
    borrower = create_borrower(unb_id="UNB-EDIT", first_name="Ada", last_name="Lovelace")

    response = borrower_client.patch(
        f"/api/borrowers/{borrower.borrower_id}/",
        {"first_name": "Adeline"},
        format="json",
    )

    assert response.status_code == 200
    assert response.data["first_name"] == "Adeline"
    assert response.data["last_name"] == "Lovelace"

    borrower.refresh_from_db()
    assert borrower.first_name == "Adeline"


def test_create_borrower_success(borrower_client):
    response = borrower_client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-NEW-01",
            "first_name": "Kobi",
            "last_name": "Mensah",
        },
        format="json",
    )

    assert response.status_code == 201
    assert response.data["unb_id"] == "UNB-NEW-01"
    assert response.data["first_name"] == "Kobi"
    assert response.data["last_name"] == "Mensah"

    borrower = Borrower.objects.get(unb_id="UNB-NEW-01")
    assert borrower.is_manual_enrollment is True


@pytest.mark.parametrize("is_deleted", [False, True])
def test_create_borrower_prevents_duplicate_unb_id(borrower_client, is_deleted):
    create_borrower(unb_id="UNB-DUP-01", is_deleted=is_deleted)

    response = borrower_client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-DUP-01",
            "first_name": "Duplicate",
            "last_name": "User",
        },
        format="json",
    )

    assert response.status_code == 400
    assert "unb_id" in response.data

@pytest.mark.parametrize(
    "payload,missing_field",
    [
        ({"first_name": "Kobi"}, "unb_id"),
        ({"unb_id": "UNB-VAL-01"}, "first_name"),
        ({"unb_id": "   ", "first_name": "Kobi"}, "unb_id"),
        ({"unb_id": "UNB-VAL-01", "first_name": "   "}, "first_name"),
    ],
)
def test_create_borrower_validates_required_fields(borrower_client, payload, missing_field):
    response = borrower_client.post(
        "/api/borrowers/",
        payload,
        format="json",
    )

    assert response.status_code == 400
    assert missing_field in response.data


def test_create_borrower_denies_faculty(db):
    user = get_user_model().objects.create_user(
        username="borrower-create-faculty",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.post(
        "/api/borrowers/",
        {
            "unb_id": "UNB-FAC-01",
            "first_name": "Unauthorized",
        },
        format="json",
    )

    assert response.status_code == 403

def test_borrower_analytics_denies_faculty(db):
    user = get_user_model().objects.create_user(
        username="borrower-analytics-faculty",
        role="FACULTY",
    )
    client = APIClient()
    client.force_authenticate(user=user)

    assert client.get("/api/analytics/borrowers/").status_code == 403
    assert (
        client.get("/api/analytics/borrowers/", {"export": "xlsx"}).status_code
        == 403
    )