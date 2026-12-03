from datetime import date
from io import BytesIO

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook

from .imports import (
    MAX_IMPORT_BYTES,
    NO_ROWS,
    TOO_LARGE,
    TOO_MANY_ROWS,
    UNREADABLE,
    ImportFileError,
    Rejection,
    parse_workbook,
)
from .models import Asset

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
