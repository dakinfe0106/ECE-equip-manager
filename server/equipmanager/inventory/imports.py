"""Equipment spreadsheet import: read the workbook, then plan and run the import."""

from dataclasses import dataclass, field
from datetime import date, datetime

from openpyxl import load_workbook

from equipmanager.text import normalize_text

from .models import Asset

MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 5000
MAX_TEXT_LENGTH = 255

NO_FILE = "Choose an .xlsx file."
UNREADABLE = "The file is not a readable .xlsx workbook."
TOO_LARGE = "The file is larger than 5 MB."
TOO_MANY_ROWS = "The workbook has more than 5,000 rows."
NO_ROWS = "The workbook has no equipment rows."
MISSING_COLUMN = "Sheet '{sheet}' is missing the {column} column."
SHEET_NAME_NEEDS_ALNUM = "Sheet name must contain a letter or number."
REQUIRED = "{field} is required."
NEEDS_ALNUM = "{field} must contain a letter or number."
TOO_LONG = "{field} is longer than 255 characters."
UNKNOWN_STATUS = "Unknown status '{value}'."
BAD_DATE = "Acquired date is not a date."
CATEGORY_ARCHIVED = "Category '{name}' is archived."
TYPE_ARCHIVED = "Equipment type '{name}' is archived."
ON_LOAN_FLAG = "On loan in spreadsheet — check out to the borrower."
TECHNICIAN_REQUIRED = "Choose a technician for the repair records."
TECHNICIAN_INVALID = "Choose an active technician."

REQUIRED_COLUMNS = (("type", "Type"), ("name", "Name"), ("status", "Status"))
ACQUIRED_HEADERS = ("aquired", "acquired")

# Spreadsheet status -> (asset status, listed as on loan).
STATUSES = {
    "available": (Asset.Status.AVAILABLE, False),
    "on loan": (Asset.Status.AVAILABLE, True),
    "in repair": (Asset.Status.UNDER_MAINTENANCE, False),
    "retired": (Asset.Status.RETIRED, False),
}


class ImportFileError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class SheetRow:
    sheet: str
    row: int
    type_name: str
    name: str
    status: str
    on_loan: bool
    acquired: date | None


@dataclass(frozen=True)
class Rejection:
    sheet: str
    row: int
    reason: str


@dataclass
class ParsedWorkbook:
    rows: list[SheetRow] = field(default_factory=list)
    rejected: list[Rejection] = field(default_factory=list)
    total_rows: int = 0


class _RowError(Exception):
    pass


def parse_workbook(upload) -> ParsedWorkbook:
    """Read the equipment rows of every visible sheet. Borrower columns are never read."""
    if upload.size > MAX_IMPORT_BYTES:
        raise ImportFileError(TOO_LARGE)
    try:
        workbook = load_workbook(upload, read_only=True, data_only=True)
    except Exception as exc:
        raise ImportFileError(UNREADABLE) from exc

    parsed = ParsedWorkbook()
    try:
        for sheet in workbook.worksheets:
            if sheet.sheet_state != "visible":
                continue
            _parse_sheet(sheet, parsed)
    finally:
        workbook.close()

    if parsed.total_rows == 0:
        raise ImportFileError(NO_ROWS)
    return parsed


def _parse_sheet(sheet, parsed: ParsedWorkbook) -> None:
    sheet_name = normalize_text(sheet.title)
    rows = sheet.iter_rows(values_only=True)
    header = next(rows, None)
    if header is None:
        return
    columns = _columns(header)
    missing = [label for key, label in REQUIRED_COLUMNS if key not in columns]
    sheet_problem = None
    if missing:
        sheet_problem = MISSING_COLUMN.format(sheet=sheet_name, column=missing[0])
    elif not _has_alnum(sheet_name):
        sheet_problem = SHEET_NAME_NEEDS_ALNUM

    for number, values in enumerate(rows, start=2):
        if all(_is_blank(value) for value in values):
            continue
        parsed.total_rows += 1
        if parsed.total_rows > MAX_IMPORT_ROWS:
            raise ImportFileError(TOO_MANY_ROWS)
        if sheet_problem:
            parsed.rejected.append(Rejection(sheet_name, number, sheet_problem))
            continue
        try:
            parsed.rows.append(_parse_row(sheet_name, number, values, columns))
        except _RowError as exc:
            parsed.rejected.append(Rejection(sheet_name, number, str(exc)))


def _columns(header) -> dict[str, int]:
    """Map the columns the import reads to their index; everything else is ignored."""
    columns = {}
    for index, value in enumerate(header):
        key = str(value).strip().casefold() if value is not None else ""
        if key in ACQUIRED_HEADERS:
            key = "acquired"
        if key in {"type", "name", "status", "acquired"} and key not in columns:
            columns[key] = index
    return columns


def _parse_row(sheet_name, number, values, columns) -> SheetRow:
    def cell(key):
        index = columns.get(key)
        return values[index] if index is not None and index < len(values) else None

    type_name = _text(cell("type"), "Type")
    name = _text(cell("name"), "Name")
    status, on_loan = _status(cell("status"))
    acquired = _acquired(cell("acquired"))
    return SheetRow(sheet_name, number, type_name, name, status, on_loan, acquired)


def _text(value, label: str) -> str:
    text = normalize_text(_cell_text(value))
    if not text:
        raise _RowError(REQUIRED.format(field=label))
    if not _has_alnum(text):
        raise _RowError(NEEDS_ALNUM.format(field=label))
    if len(text) > MAX_TEXT_LENGTH:
        raise _RowError(TOO_LONG.format(field=label))
    return text


def _status(value) -> tuple[str, bool]:
    text = " ".join(_cell_text(value).split())
    if not text:
        raise _RowError(REQUIRED.format(field="Status"))
    try:
        return STATUSES[text.casefold()]
    except KeyError:
        raise _RowError(UNKNOWN_STATUS.format(value=text)) from None


def _acquired(value) -> date | None:
    if _is_blank(value):
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            pass
    raise _RowError(BAD_DATE)


def _cell_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value)


def _is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _has_alnum(value: str) -> bool:
    return any(character.isalnum() for character in value)
