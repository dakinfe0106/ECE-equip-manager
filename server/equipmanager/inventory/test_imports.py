import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from io import BytesIO
from threading import Barrier

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import close_old_connections
from django.utils import timezone
from openpyxl import Workbook

from maintenance.models import MaintenanceRecord

from . import imports
from .imports import (
    MAX_IMPORT_BYTES,
    NO_ROWS,
    ON_LOAN_FLAG,
    TECHNICIAN_INVALID,
    TECHNICIAN_REQUIRED,
    TOO_LARGE,
    TOO_MANY_ROWS,
    UNREADABLE,
    ImportFileError,
    ImportTechnicianError,
    Rejection,
    parse_workbook,
    plan_import,
    run_import,
)
from .models import Asset, Category, EquipmentType

HEADER = ("Id", "Type", "Name", "Aquired", "Status", "Borrower", "Check-out", "Return")


def workbook_file(sheets, hidden=()):
    """Build an .xlsx upload; each sheet is a list of tuples, the first being the header."""
    workbook = Workbook()
    workbook.remove(workbook.active)
    for title, rows in sheets.items():
        sheet = workbook.create_sheet(title)
        for row in rows:
            sheet.append(row)
        if title in hidden:
            sheet.sheet_state = "hidden"
    buffer = BytesIO()
    workbook.save(buffer)
    return SimpleUploadedFile("equipment.xlsx", buffer.getvalue())


def row(type_name="Digital", name="Digital Kit", acquired=None, status="AVAILABLE", borrower=None):
    return (1, type_name, name, acquired, status, borrower, None, None)


def test_parses_rows_and_maps_statuses():
    acquired = date(2022, 8, 18)  # Excel stores it as a datetime
    upload = workbook_file({
        "Lab Kits": [
            HEADER,
            row(acquired=acquired, status="AVAILABLE"),
            row(acquired=acquired, status="ON LOAN", borrower="SomeoneX"),
            row(acquired=acquired, status="IN REPAIR"),
            row(acquired=acquired, status="RETIRED"),
        ]
    })

    parsed = parse_workbook(upload)

    assert parsed.rejected == []
    assert parsed.total_rows == 4
    assert [r.status for r in parsed.rows] == [
        Asset.Status.AVAILABLE,
        Asset.Status.AVAILABLE,
        Asset.Status.UNDER_MAINTENANCE,
        Asset.Status.RETIRED,
    ]
    assert [r.on_loan for r in parsed.rows] == [False, True, False, False]
    assert [r.row for r in parsed.rows] == [2, 3, 4, 5]
    first = parsed.rows[0]
    assert (first.sheet, first.type_name, first.name) == ("Lab Kits", "Digital", "Digital Kit")
    assert first.acquired == date(2022, 8, 18)
    assert "SomeoneX" not in repr(parsed)


def test_status_is_case_and_space_insensitive():
    upload = workbook_file({
        "Lab Kits": [HEADER, row(status=" on  loan "), row(status="In Repair")]
    })

    parsed = parse_workbook(upload)

    assert parsed.rejected == []
    assert [(r.status, r.on_loan) for r in parsed.rows] == [
        (Asset.Status.AVAILABLE, True),
        (Asset.Status.UNDER_MAINTENANCE, False),
    ]


def test_accepts_acquired_spelling_and_optional_date():
    header = ("Type", "Name", "Acquired ", "Status")
    upload = workbook_file({
        "Bench Tools": [
            header,
            ("Heat Gun", "Heat Gun A", None, "AVAILABLE"),
            ("Heat Gun", "Heat Gun B", "2024-03-01", "AVAILABLE"),
            ("Heat Gun", "Heat Gun C", "March", "AVAILABLE"),
        ]
    })

    parsed = parse_workbook(upload)

    assert [r.acquired for r in parsed.rows] == [None, date(2024, 3, 1)]
    assert parsed.rejected == [Rejection("Bench Tools", 4, "Acquired date is not a date.")]


def test_rejects_bad_cells():
    upload = workbook_file({
        "Lab Kits": [
            HEADER,
            row(type_name=None),
            row(name="---"),
            row(name="x" * 256),
            row(status="BROKEN"),
            row(status=None),
        ]
    })

    parsed = parse_workbook(upload)

    assert parsed.rows == []
    assert parsed.total_rows == 5
    assert [(r.row, r.reason) for r in parsed.rejected] == [
        (2, "Type is required."),
        (3, "Name must contain a letter or number."),
        (4, "Name is longer than 255 characters."),
        (5, "Unknown status 'BROKEN'."),
        (6, "Status is required."),
    ]


def test_numeric_cells_become_text():
    upload = workbook_file({"Lab Kits": [HEADER, row(type_name=5, name=3.0)]})

    parsed = parse_workbook(upload)

    assert (parsed.rows[0].type_name, parsed.rows[0].name) == ("5", "3")


def test_missing_column_rejects_every_row():
    upload = workbook_file({
        "Lab Kits": [("Type", "Name"), ("Digital", "Kit A"), ("Digital", "Kit B")]
    })

    parsed = parse_workbook(upload)

    assert parsed.rows == []
    assert parsed.rejected == [
        Rejection("Lab Kits", 2, "Sheet 'Lab Kits' is missing the Status column."),
        Rejection("Lab Kits", 3, "Sheet 'Lab Kits' is missing the Status column."),
    ]


def test_skips_blank_rows_hidden_and_empty_sheets():
    upload = workbook_file(
        {
            "Lab Kits": [HEADER, row(name="Kit A"), (None,) * 8, ("", " ", None), row(name="Kit B")],
            "Old Stock": [HEADER, row(name="Hidden Kit")],
            "Empty": [HEADER],
        },
        hidden=("Old Stock",),
    )

    parsed = parse_workbook(upload)

    assert [(r.sheet, r.row, r.name) for r in parsed.rows] == [
        ("Lab Kits", 2, "Kit A"),
        ("Lab Kits", 5, "Kit B"),
    ]
    assert parsed.total_rows == 2
    assert parsed.rejected == []


def test_sheet_name_without_letters_rejects_rows():
    upload = workbook_file({"---": [HEADER, row()]})

    parsed = parse_workbook(upload)

    assert parsed.rows == []
    assert parsed.rejected == [Rejection("---", 2, "Sheet name must contain a letter or number.")]



EXPORT_HEADER = (
    "Asset ID", "Name", "Serial Number", "Category", "Equipment Type", "Acquisition Date", "Status",
)


def test_reads_the_inventory_export_layout():
    upload = workbook_file({
        "Inventory": [
            EXPORT_HEADER,
            ("EMS-000001", "Dell Latitude", "SN-1", "Computers", "Laptop", date(2023, 1, 5), "Available"),
            ("EMS-000002", "Fluke 117", None, "Test Bench", "Multimeter", None, "On loan"),
            ("EMS-000003", "Rigol DS1054", "SN-3", "Test Bench", "Oscilloscope", None, "Under maintenance"),
            ("EMS-000004", "Old Kit", "", "Lab Kits", "Digital", None, "Retired"),
        ]
    })

    parsed = parse_workbook(upload)

    assert parsed.rejected == []
    assert [(r.category, r.type_name, r.name, r.serial) for r in parsed.rows] == [
        ("Computers", "Laptop", "Dell Latitude", "SN-1"),
        ("Test Bench", "Multimeter", "Fluke 117", ""),
        ("Test Bench", "Oscilloscope", "Rigol DS1054", "SN-3"),
        ("Lab Kits", "Digital", "Old Kit", ""),
    ]
    assert [(r.status, r.on_loan) for r in parsed.rows] == [
        (Asset.Status.AVAILABLE, False),
        (Asset.Status.AVAILABLE, True),
        (Asset.Status.UNDER_MAINTENANCE, False),
        (Asset.Status.RETIRED, False),
    ]
    assert parsed.rows[0].acquired == date(2023, 1, 5)


def test_status_accepts_stored_values():
    upload = workbook_file({
        "Lab Kits": [HEADER, row(status="Under_Maintenance"), row(status="On_Loan")]
    })

    parsed = parse_workbook(upload)

    assert [(r.status, r.on_loan) for r in parsed.rows] == [
        (Asset.Status.UNDER_MAINTENANCE, False),
        (Asset.Status.AVAILABLE, True),
    ]


def test_sheet_name_is_the_category_without_a_category_column():
    parsed = parse_workbook(workbook_file({"Lab Kits": [HEADER, row()]}))

    assert parsed.rows[0].category == "Lab Kits"
    assert parsed.rows[0].serial == ""


def test_category_column_cells_are_checked():
    header = ("Category", "Type", "Name", "Status", "Serial Number")
    upload = workbook_file({
        "---": [
            header,
            (None, "Digital", "Kit A", "Available", None),
            ("---", "Digital", "Kit B", "Available", None),
            ("Lab Kits", "Digital", "Kit C", "Available", "x" * 101),
            ("Lab Kits", "Digital", "Kit D", "Available", None),
        ]
    })

    parsed = parse_workbook(upload)

    assert [(r.row, r.reason) for r in parsed.rejected] == [
        (2, "Category is required."),
        (3, "Category must contain a letter or number."),
        (4, "Serial Number is longer than 100 characters."),
    ]
    assert [(r.sheet, r.category, r.name) for r in parsed.rows] == [("---", "Lab Kits", "Kit D")]


def test_corrupt_sheet_is_unreadable():
    import zipfile

    source = BytesIO(workbook_file({"Lab Kits": [HEADER, row()]}).read())
    broken = BytesIO()
    with zipfile.ZipFile(source) as original, zipfile.ZipFile(broken, "w") as copy:
        for item in original.infolist():
            data = original.read(item)
            if item.filename == "xl/worksheets/sheet1.xml":
                data = data[: len(data) // 2]
            copy.writestr(item, data)

    with pytest.raises(ImportFileError) as excinfo:
        parse_workbook(SimpleUploadedFile("equipment.xlsx", broken.getvalue()))
    assert excinfo.value.message == UNREADABLE


def test_file_errors():
    with pytest.raises(ImportFileError) as excinfo:
        parse_workbook(SimpleUploadedFile("notes.xlsx", b"not a workbook"))
    assert excinfo.value.message == UNREADABLE

    large = workbook_file({"Lab Kits": [HEADER, row()]})
    large.size = MAX_IMPORT_BYTES + 1
    with pytest.raises(ImportFileError) as excinfo:
        parse_workbook(large)
    assert excinfo.value.message == TOO_LARGE

    many = workbook_file({"Lab Kits": [HEADER] + [row()] * 5001})
    with pytest.raises(ImportFileError) as excinfo:
        parse_workbook(many)
    assert excinfo.value.message == TOO_MANY_ROWS

    empty = workbook_file({"Lab Kits": [HEADER], "Bench Tools": [HEADER]})
    with pytest.raises(ImportFileError) as excinfo:
        parse_workbook(empty)
    assert excinfo.value.message == NO_ROWS


# --- Planner -----------------------------------------------------------------

JUNE_8 = date(2020, 6, 8)


def plan(sheets):
    return plan_import(parse_workbook(workbook_file(sheets)))


def existing_assets(equipment_type, count, name="Digital Kit", acquired=JUNE_8, **fields):
    for _ in range(count):
        Asset.objects.create(type=equipment_type, name=name, acquisition_date=acquired, **fields)


@pytest.fixture
def digital():
    category = Category.objects.create(name="Lab Kit")
    return EquipmentType.objects.create(category=category, name="Digital")


@pytest.mark.django_db
def test_new_workbook_adds_every_row():
    result = plan({
        "Lab Kits": [HEADER, row(name="Digital Kit"), row(name="Digital Kit"), row(name="Analog Kit")],
    })

    assert len(result.to_add) == 3
    assert result.skipped == []
    assert result.total_rows == 3
    assert result.category_for == {"labkit": None}
    assert result.category_names == {"labkit": "Lab Kits"}
    assert result.type_for == {("labkit", "digital"): None}
    assert result.type_names == {("labkit", "digital"): "Digital"}


@pytest.mark.django_db
def test_reuses_variant_category_and_type(digital):
    result = plan({"Lab Kits": [HEADER, row(type_name="digital")]})

    assert result.category_for == {"labkit": digital.category}
    assert result.category_names == {"labkit": "Lab Kit"}
    assert result.type_for == {("labkit", "digital"): digital}
    assert result.type_names == {("labkit", "digital"): "Digital"}
    assert len(result.to_add) == 1


@pytest.mark.django_db
def test_sheets_with_same_key_share_category(digital):
    existing_assets(digital, 1)

    result = plan({
        "Lab Kits": [HEADER, row(acquired=JUNE_8)],
        "Lab kit": [HEADER, row(acquired=JUNE_8)],
    })

    assert list(result.category_for) == ["labkit"]
    assert len(result.skipped) == 1
    assert [(r.sheet, r.row) for r in result.to_add] == [("Lab kit", 2)]


@pytest.mark.django_db
def test_identical_rows_on_whitespace_twin_sheets_add_only_surplus(digital):
    existing_assets(digital, 1)

    result = plan({
        "Lab Kits": [HEADER, row(acquired=JUNE_8)],
        " Lab Kits": [HEADER, row(acquired=JUNE_8)],
    })

    assert len(result.to_add) == 1
    assert len(result.skipped) == 1


@pytest.mark.django_db
def test_count_matching_adds_only_surplus(digital):
    existing_assets(digital, 10)

    result = plan({
        "Lab Kits": [HEADER] + [row(name="digital kit", acquired=JUNE_8)] * 12,
    })

    assert [r.row for r in result.to_add] == [12, 13]
    assert len(result.skipped) == 10


@pytest.mark.django_db
def test_same_name_different_date_is_a_different_group(digital):
    existing_assets(digital, 1)

    result = plan({"Lab Kits": [HEADER, row(acquired=date(2021, 1, 1))]})

    assert len(result.to_add) == 1
    assert result.skipped == []


@pytest.mark.django_db
def test_retired_and_archived_assets_still_count(digital):
    existing_assets(digital, 1, status=Asset.Status.RETIRED)
    existing_assets(digital, 1, is_deleted=True)

    result = plan({"Lab Kits": [HEADER, row(acquired=JUNE_8), row(acquired=JUNE_8)]})

    assert result.to_add == []
    assert len(result.skipped) == 2


@pytest.mark.django_db
def test_archived_category_or_type_rejects_rows(digital):
    Category.objects.create(name="Monitors", is_deleted=True)
    EquipmentType.objects.create(category=digital.category, name="Oscilloscopes", is_deleted=True)

    result = plan({
        "Monitor": [HEADER, row(type_name="LCD", name="Monitor A")],
        "Lab Kits": [HEADER, row(type_name="Oscilloscope", name="Scope A"), row(name="Kit A")],
    })

    assert result.rejected == [
        Rejection("Monitor", 2, "Category 'Monitors' is archived."),
        Rejection("Lab Kits", 2, "Equipment type 'Oscilloscopes' is archived."),
    ]
    assert [(r.sheet, r.name) for r in result.to_add] == [("Lab Kits", "Kit A")]
    assert "monitor" not in result.category_for
    assert ("labkit", "oscilloscope") not in result.type_for



@pytest.mark.django_db
def test_category_column_decides_the_category(digital):
    header = ("Category", "Type", "Name", "Status")
    result = plan({
        "Inventory": [header, ("Lab Kits", "Digital", "Kit A", "Available"), ("Computers", "Laptop", "Dell", "Available")],
    })

    assert result.category_for == {"labkit": digital.category, "computer": None}
    assert result.category_names == {"labkit": "Lab Kit", "computer": "Computers"}
    assert result.type_for == {("labkit", "digital"): digital, ("computer", "laptop"): None}


@pytest.mark.django_db
def test_serial_number_is_part_of_the_match(digital):
    existing_assets(digital, 1, serial_number="SN-1")
    header = ("Type", "Name", "Acquired", "Status", "Serial Number")

    result = plan({
        "Lab Kits": [
            header,
            ("Digital", "Digital Kit", JUNE_8, "Available", "SN-2"),
            ("Digital", "Digital Kit", JUNE_8, "Available", None),
            ("Digital", "Digital Kit", JUNE_8, "Available", " sn-1 "),
        ],
    })

    assert [r.row for r in result.skipped] == [4]
    assert [r.row for r in result.to_add] == [2, 3]


@pytest.mark.django_db
def test_parser_rejections_carry_through():
    result = plan({"Lab Kits": [HEADER, row(status="BROKEN"), row()]})

    assert result.rejected == [Rejection("Lab Kits", 2, "Unknown status 'BROKEN'.")]
    assert result.total_rows == 2
    assert len(result.to_add) == 1


# --- Service -----------------------------------------------------------------

FOUR_STATUSES = [
    HEADER,
    row(name="Kit A", status="AVAILABLE"),
    row(name="Kit B", status="ON LOAN"),
    row(name="Kit C", status="IN REPAIR"),
    row(name="Kit D", status="RETIRED"),
]


def make_user(username, role="TECHNICIAN", **fields):
    return get_user_model().objects.create_user(
        username=username, password="test-password", role=role, **fields
    )


def record_counts():
    return (
        Category.objects.count(),
        EquipmentType.objects.count(),
        Asset.objects.count(),
        MaintenanceRecord.objects.count(),
    )


def run(sheets, technician=None, commit=True):
    return run_import(
        upload=workbook_file(sheets),
        repair_technician_id=technician.pk if technician else None,
        commit=commit,
    )


@pytest.mark.django_db
def test_preview_saves_nothing():
    before = record_counts()

    summary = run({"Lab Kits": FOUR_STATUSES}, commit=False)

    assert summary["totals"] == {"rows": 4, "added": 4, "skipped": 0, "rejected": 0, "repairs": 1}
    assert summary["flagged"] == [{
        "sheet": "Lab Kits", "row": 3, "name": "Kit B", "asset_identifier": None, "reason": ON_LOAN_FLAG,
    }]
    assert summary["categories_created"] == ["Lab Kits"]
    assert summary["types_created"] == [{"category": "Lab Kits", "name": "Digital"}]
    assert summary["sheets"] == [{"name": "Lab Kits", "added": 4, "skipped": 0, "rejected": 0}]
    assert summary["groups"] == [{"category": "Lab Kits", "type": "Digital", "added": 4, "skipped": 0}]
    assert record_counts() == before


@pytest.mark.django_db
def test_commit_creates_records():
    technician = make_user("import-tech")

    summary = run({"Lab Kits": FOUR_STATUSES}, technician)

    assets = list(Asset.objects.order_by("asset_id"))
    assert [a.name for a in assets] == ["Kit A", "Kit B", "Kit C", "Kit D"]
    assert all(a.asset_identifier.startswith("EMS-") for a in assets)
    assert [a.status for a in assets] == [
        Asset.Status.AVAILABLE,
        Asset.Status.AVAILABLE,
        Asset.Status.UNDER_MAINTENANCE,
        Asset.Status.RETIRED,
    ]
    assert assets[0].type.name == "Digital"
    assert assets[0].type.category.name == "Lab Kits"
    record = MaintenanceRecord.objects.get()
    assert (record.asset, record.maintenance_type, record.priority) == (assets[2], "Repair", "Medium")
    assert (record.start_date, record.technician, record.end_date) == (timezone.localdate(), technician, None)
    assert summary["flagged"][0]["asset_identifier"] == assets[1].asset_identifier
    assert summary["categories_created"] == ["Lab Kits"]
    assert summary["totals"]["added"] == 4


@pytest.mark.django_db
def test_reupload_adds_nothing():
    technician = make_user("import-tech")
    run({"Lab Kits": FOUR_STATUSES}, technician)

    summary = run({"Lab Kits": FOUR_STATUSES}, technician)

    assert summary["totals"]["added"] == 0
    assert summary["totals"]["skipped"] == 4
    assert summary["totals"]["repairs"] == 0
    assert summary["categories_created"] == []
    assert summary["groups"] == []
    assert Asset.objects.count() == 4
    assert MaintenanceRecord.objects.count() == 1


@pytest.mark.django_db
def test_extended_workbook_adds_only_new_rows():
    technician = make_user("import-tech")
    run({"Lab Kits": FOUR_STATUSES}, technician)

    summary = run({"Lab Kits": FOUR_STATUSES + [row(name="Kit E"), row(name="Kit A")]}, technician)

    assert summary["totals"]["added"] == 2
    assert Asset.objects.count() == 6
    assert summary["groups"] == [{"category": "Lab Kits", "type": "Digital", "added": 2, "skipped": 4}]


@pytest.mark.django_db
def test_technician_rules():
    before = record_counts()
    with pytest.raises(ImportTechnicianError) as excinfo:
        run({"Lab Kits": FOUR_STATUSES})
    assert excinfo.value.message == TECHNICIAN_REQUIRED
    assert record_counts() == before

    invalid = [
        make_user("faculty", role="FACULTY"),
        make_user("inactive-tech", is_active=False),
        make_user("admin", role="ADMINISTRATOR"),
    ]
    for user in invalid:
        for commit in (True, False):
            with pytest.raises(ImportTechnicianError) as excinfo:
                run({"Lab Kits": FOUR_STATUSES}, user, commit=commit)
            assert excinfo.value.message == TECHNICIAN_INVALID
    assert record_counts() == before

    assert run({"Lab Kits": FOUR_STATUSES}, commit=False)["totals"]["repairs"] == 1
    assert run({"Lab Kits": [HEADER, row()]})["totals"]["added"] == 1


@pytest.mark.django_db
def test_failure_rolls_back_everything(monkeypatch):
    technician = make_user("import-tech")

    def broken(**kwargs):
        raise RuntimeError("maintenance failed")

    monkeypatch.setattr(imports, "start_maintenance", broken)

    with pytest.raises(RuntimeError):
        run({"Lab Kits": FOUR_STATUSES}, technician)

    assert record_counts() == (0, 0, 0, 0)


@pytest.mark.django_db
def test_borrower_values_never_in_summary():
    upload_rows = [HEADER, (1, "Digital", "Kit A", None, "ON LOAN", "PrivateName", "2025-01-02", "2025-02-03")]

    preview = run({"Lab Kits": upload_rows}, commit=False)
    summary = run({"Lab Kits": upload_rows})

    for result in (preview, summary):
        text = json.dumps(result)
        assert "PrivateName" not in text
        assert "2025-01-02" not in text
        assert "2025-02-03" not in text


@pytest.mark.django_db
def test_summary_lists_are_capped():
    summary = run({"Lab Kits": [HEADER] + [row(status="BROKEN")] * 600}, commit=False)

    assert len(summary["rejected"]) == 500
    assert summary["totals"]["rejected"] == 600
    assert summary["rejected"][0] == {"sheet": "Lab Kits", "row": 2, "reason": "Unknown status 'BROKEN'."}


@pytest.mark.django_db
def test_summary_lists_sheets_in_workbook_order():
    summary = run({
        "Bench Tools": [HEADER, row(type_name="Heat Gun", name="Gun A"), row(status="BROKEN")],
        "Lab Kits": [HEADER, row()],
    }, commit=False)

    assert summary["sheets"] == [
        {"name": "Bench Tools", "added": 1, "skipped": 0, "rejected": 1},
        {"name": "Lab Kits", "added": 1, "skipped": 0, "rejected": 0},
    ]
    assert summary["types_created"] == [
        {"category": "Bench Tools", "name": "Heat Gun"},
        {"category": "Lab Kits", "name": "Digital"},
    ]



@pytest.mark.django_db
def test_inventory_export_imports_back():
    from rest_framework.test import APIClient

    labs = Category.objects.create(name="Lab Kits")
    bench = Category.objects.create(name="Test Bench")
    digital = EquipmentType.objects.create(category=labs, name="Digital")
    meter = EquipmentType.objects.create(category=bench, name="Multimeter")
    Asset.objects.create(type=digital, name="Kit A", serial_number="SN-1", acquisition_date=JUNE_8)
    Asset.objects.create(type=digital, name="Kit A", serial_number="SN-2", acquisition_date=JUNE_8)
    Asset.objects.create(type=meter, name="Fluke 117", status=Asset.Status.ON_LOAN)
    Asset.objects.create(type=meter, name="Fluke 87", status=Asset.Status.UNDER_MAINTENANCE)
    Asset.objects.create(type=meter, name="Fluke 17", status=Asset.Status.RETIRED)
    technician = make_user("import-tech")
    client = APIClient()
    client.force_authenticate(user=technician)
    exported = client.get("/api/assets/export/")
    assert exported.status_code == 200

    def upload():
        return SimpleUploadedFile("export.xlsx", exported.content)

    def inventory():
        return sorted(
            (a.type.category.name, a.type.name, a.name, a.serial_number, a.acquisition_date, a.status)
            for a in Asset.objects.select_related("type__category")
        )

    before = inventory()
    again = run_import(upload=upload(), repair_technician_id=technician.pk, commit=True)
    assert again["totals"] == {"rows": 5, "added": 0, "skipped": 5, "rejected": 0, "repairs": 0}

    Asset.objects.all().delete()
    EquipmentType.objects.all().delete()
    Category.objects.all().delete()
    rebuilt = run_import(upload=upload(), repair_technician_id=technician.pk, commit=True)

    assert rebuilt["totals"] == {"rows": 5, "added": 5, "skipped": 0, "rejected": 0, "repairs": 1}
    assert rebuilt["categories_created"] == ["Lab Kits", "Test Bench"]
    # On loan comes back Available and listed for checkout; everything else matches.
    expected = sorted(
        (*item[:5], Asset.Status.AVAILABLE if item[5] == Asset.Status.ON_LOAN else item[5]) for item in before
    )
    assert inventory() == expected
    assert [f["name"] for f in rebuilt["flagged"]] == ["Fluke 117"]
    assert MaintenanceRecord.objects.get().asset.name == "Fluke 87"


@pytest.mark.django_db
def test_summary_groups_by_category_column():
    header = ("Category", "Type", "Name", "Status")
    summary = run({
        "Inventory": [header, ("Lab Kits", "Digital", "Kit A", "Available"), ("Computers", "Laptop", "Dell", "Available")],
    }, commit=False)

    assert summary["groups"] == [
        {"category": "Lab Kits", "type": "Digital", "added": 1, "skipped": 0},
        {"category": "Computers", "type": "Laptop", "added": 1, "skipped": 0},
    ]
    assert summary["sheets"] == [{"name": "Inventory", "added": 2, "skipped": 0, "rejected": 0}]


@pytest.mark.django_db(transaction=True)
def test_concurrent_imports_add_once():
    sheets = {"Lab Kits": [HEADER, row(name="Kit A"), row(name="Kit B"), row(name="Kit C")]}
    barrier = Barrier(2)

    def commit(_):
        close_old_connections()
        try:
            upload = workbook_file(sheets)
            barrier.wait(timeout=10)
            return run_import(upload=upload, repair_technician_id=None, commit=True)["totals"]["added"]
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        added = list(executor.map(commit, range(2)))

    assert sorted(added) == [0, 3]
    assert Asset.objects.count() == 3
    assert Category.objects.count() == 1
