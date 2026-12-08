"""Equipment spreadsheet import: read the workbook, then plan and run the import."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime

from django.contrib.auth import get_user_model
from django.db import IntegrityError, connection, transaction
from django.utils import timezone
from openpyxl import load_workbook

from equipmanager.text import name_key, normalize_text
from maintenance.services import start_maintenance

from .models import Asset, Category, EquipmentType, reserve_asset_identifiers

MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 5000
MAX_TEXT_LENGTH = 255
MAX_SERIAL_LENGTH = 100
SUMMARY_LIST_LIMIT = 500
# Serializes committed imports so two uploads of the same file add assets once.
IMPORT_LOCK_KEY = 80_001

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
SERIAL_TOO_LONG = "Serial Number is longer than 100 characters."
UNKNOWN_STATUS = "Unknown status '{value}'."
BAD_DATE = "Acquired date is not a date."
CATEGORY_ARCHIVED = "Category '{name}' is archived."
TYPE_ARCHIVED = "Equipment type '{name}' is archived."
ON_LOAN_FLAG = "On loan in spreadsheet — check out to the borrower."
TECHNICIAN_REQUIRED = "Choose a technician for the repair records."
TECHNICIAN_INVALID = "Choose an active technician."

REQUIRED_COLUMNS = (("type", "Type"), ("name", "Name"), ("status", "Status"))
# Header (case and spacing ignored) -> column the import reads. Covers the
# client's equipment list and this app's inventory export.
HEADERS = {
    "category": "category",
    "type": "type",
    "equipment type": "type",
    "name": "name",
    "serial number": "serial",
    "status": "status",
    "aquired": "acquired",
    "acquired": "acquired",
    "acquisition date": "acquired",
}

# Spreadsheet status -> (asset status, listed as on loan).
STATUSES = {
    "available": (Asset.Status.AVAILABLE, False),
    "on loan": (Asset.Status.AVAILABLE, True),
    "in repair": (Asset.Status.UNDER_MAINTENANCE, False),
    "under maintenance": (Asset.Status.UNDER_MAINTENANCE, False),
    "retired": (Asset.Status.RETIRED, False),
}


class ImportFileError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class ImportTechnicianError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


# eq=False: each row is its own item, even when two rows hold the same values.
@dataclass(frozen=True, eq=False)
class SheetRow:
    sheet: str
    row: int
    type_name: str
    name: str
    status: str
    on_loan: bool
    acquired: date | None
    category: str  # the Category cell, or the sheet name when there is no Category column
    serial: str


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
    sheets: list[str] = field(default_factory=list)  # sheets with data rows, in workbook order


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
    except ImportFileError:
        raise
    except Exception as exc:
        # Read-only mode parses sheet XML lazily, so a broken sheet fails here.
        raise ImportFileError(UNREADABLE) from exc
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
    elif "category" not in columns and not name_key(sheet_name):
        sheet_problem = SHEET_NAME_NEEDS_ALNUM

    for number, values in enumerate(rows, start=2):
        if all(_is_blank(value) for value in values):
            continue
        parsed.total_rows += 1
        if parsed.total_rows > MAX_IMPORT_ROWS:
            raise ImportFileError(TOO_MANY_ROWS)
        if sheet_name not in parsed.sheets:
            parsed.sheets.append(sheet_name)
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
        key = HEADERS.get(" ".join(_cell_text(value).split()).casefold())
        if key is not None and key not in columns:
            columns[key] = index
    return columns


def _parse_row(sheet_name, number, values, columns) -> SheetRow:
    def cell(key):
        index = columns.get(key)
        return values[index] if index is not None and index < len(values) else None

    category = _text(cell("category"), "Category") if "category" in columns else sheet_name
    type_name = _text(cell("type"), "Type")
    name = _text(cell("name"), "Name")
    status, on_loan = _status(cell("status"))
    acquired = _acquired(cell("acquired"))
    serial = normalize_text(_cell_text(cell("serial")))
    if len(serial) > MAX_SERIAL_LENGTH:
        raise _RowError(SERIAL_TOO_LONG)
    return SheetRow(sheet_name, number, type_name, name, status, on_loan, acquired, category, serial)


def _text(value, label: str) -> str:
    text = normalize_text(_cell_text(value))
    if not text:
        raise _RowError(REQUIRED.format(field=label))
    if not name_key(text):
        raise _RowError(NEEDS_ALNUM.format(field=label))
    if len(text) > MAX_TEXT_LENGTH:
        raise _RowError(TOO_LONG.format(field=label))
    return text


def _status(value) -> tuple[str, bool]:
    text = " ".join(_cell_text(value).split())
    if not text:
        raise _RowError(REQUIRED.format(field="Status"))
    try:
        return STATUSES[" ".join(text.replace("_", " ").split()).casefold()]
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


@dataclass
class ImportPlan:
    total_rows: int
    to_add: list[SheetRow]
    skipped: list[SheetRow]
    rejected: list[Rejection]
    category_for: dict[str, Category | None]
    category_names: dict[str, str]
    type_for: dict[tuple[str, str], EquipmentType | None]
    type_names: dict[tuple[str, str], str]


def _group_key(category_key: str, type_key: str, name: str, acquired: date | None, serial: str):
    return (category_key, type_key, normalize_text(name).casefold(), acquired, normalize_text(serial).casefold())


def plan_import(parsed: ParsedWorkbook) -> ImportPlan:
    """Match rows to existing categories and types, and decide which rows are new.

    Rows group by (category, type, name, acquired date, serial number). Assets already in a
    group, of any status and archived ones included, are counted; only the last
    rows beyond that count are added. Nothing is written.
    """
    category_for: dict[str, Category | None] = {}
    category_names: dict[str, str] = {}
    type_for: dict[tuple[str, str], EquipmentType | None] = {}
    type_names: dict[tuple[str, str], str] = {}
    archived: dict[tuple[str, str] | str, str] = {}
    rejected = list(parsed.rejected)
    accepted: list[tuple[SheetRow, tuple]] = []

    for sheet_row in parsed.rows:
        category_key = name_key(sheet_row.category)
        if category_key not in category_for and category_key not in archived:
            category = Category.find_conflict(sheet_row.category)
            if category is not None and category.is_deleted:
                archived[category_key] = CATEGORY_ARCHIVED.format(name=category.name)
            else:
                category_for[category_key] = category
                category_names[category_key] = category.name if category else sheet_row.category
        if category_key in archived:
            rejected.append(Rejection(sheet_row.sheet, sheet_row.row, archived[category_key]))
            continue

        type_key = (category_key, name_key(sheet_row.type_name))
        if type_key not in type_for and type_key not in archived:
            category = category_for[category_key]
            equipment_type = (
                EquipmentType.find_conflict(category.pk, sheet_row.type_name) if category else None
            )
            if equipment_type is not None and equipment_type.is_deleted:
                archived[type_key] = TYPE_ARCHIVED.format(name=equipment_type.name)
            else:
                type_for[type_key] = equipment_type
                type_names[type_key] = equipment_type.name if equipment_type else sheet_row.type_name
        if type_key in archived:
            rejected.append(Rejection(sheet_row.sheet, sheet_row.row, archived[type_key]))
            continue

        accepted.append(
            (sheet_row, _group_key(*type_key, sheet_row.name, sheet_row.acquired, sheet_row.serial))
        )

    existing: Counter = Counter()
    for type_key, equipment_type in type_for.items():
        if equipment_type is None:
            continue
        for name, acquired, serial in Asset.objects.filter(type=equipment_type).values_list(
            "name", "acquisition_date", "serial_number"
        ):
            existing[_group_key(*type_key, name, acquired, serial)] += 1

    group_rows: dict[tuple, list[SheetRow]] = defaultdict(list)
    for sheet_row, group in accepted:
        group_rows[group].append(sheet_row)
    adding = set()
    for group, rows in group_rows.items():
        surplus = max(0, len(rows) - existing[group])
        adding.update(rows[len(rows) - surplus:])

    return ImportPlan(
        total_rows=parsed.total_rows,
        to_add=[r for r, _ in accepted if r in adding],
        skipped=[r for r, _ in accepted if r not in adding],
        rejected=rejected,
        category_for=category_for,
        category_names=category_names,
        type_for=type_for,
        type_names=type_names,
    )


def run_import(*, upload, repair_technician_id: int | None, commit: bool) -> dict:
    """Preview (`commit=False`) or run the import and return its summary.

    A commit is all or nothing. In Repair rows become assets with an open Repair
    record assigned to `repair_technician_id`.
    """
    parsed = parse_workbook(upload)
    if repair_technician_id is not None:
        _check_technician(repair_technician_id)
    if not commit:
        return _summary(parsed, plan_import(parsed), identifiers={})

    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [IMPORT_LOCK_KEY])
        plan = plan_import(parsed)
        repairs = [r for r in plan.to_add if r.status == Asset.Status.UNDER_MAINTENANCE]
        if repairs and repair_technician_id is None:
            raise ImportTechnicianError(TECHNICIAN_REQUIRED)
        identifiers = _write(plan, repair_technician_id)
    return _summary(parsed, plan, identifiers)


def _check_technician(user_id) -> None:
    User = get_user_model()
    if not User.objects.filter(pk=user_id, is_active=True, role=User.Role.TECHNICIAN).exists():
        raise ImportTechnicianError(TECHNICIAN_INVALID)


def _write(plan: ImportPlan, repair_technician_id: int | None) -> dict[SheetRow, str]:
    categories = {}
    for key, category in plan.category_for.items():
        category = category or _create_or_get(
            lambda key=key: Category.objects.create(name=plan.category_names[key]),
            lambda key=key: Category.find_conflict(plan.category_names[key]),
        )
        category = Category.objects.select_for_update(of=("self",)).get(pk=category.pk)
        if category.is_deleted:
            raise ImportFileError(CATEGORY_ARCHIVED.format(name=category.name))
        categories[key] = category

    types = {}
    for (category_key, type_key), equipment_type in plan.type_for.items():
        category = categories[category_key]
        name = plan.type_names[(category_key, type_key)]
        equipment_type = equipment_type or _create_or_get(
            lambda category=category, name=name: EquipmentType.objects.create(category=category, name=name),
            lambda category=category, name=name: EquipmentType.find_conflict(category.pk, name),
        )
        equipment_type = (
            EquipmentType.objects.select_for_update(of=("self",))
            .select_related("category")
            .get(pk=equipment_type.pk)
        )
        if equipment_type.is_deleted or equipment_type.category.is_deleted:
            raise ImportFileError(TYPE_ARCHIVED.format(name=equipment_type.name))
        types[(category_key, type_key)] = equipment_type

    identifiers = {}
    for sheet_row, identifier in zip(
        plan.to_add, reserve_asset_identifiers(len(plan.to_add)), strict=True
    ):
        in_repair = sheet_row.status == Asset.Status.UNDER_MAINTENANCE
        asset = Asset.objects.create(
            type=types[(name_key(sheet_row.category), name_key(sheet_row.type_name))],
            asset_identifier=identifier,
            name=sheet_row.name,
            serial_number=sheet_row.serial,
            acquisition_date=sheet_row.acquired,
            # start_maintenance moves an Available asset into maintenance.
            status=Asset.Status.AVAILABLE if in_repair else sheet_row.status,
        )
        if in_repair:
            start_maintenance(
                asset_id=asset.pk,
                technician_id=repair_technician_id,
                maintenance_type="Repair",
                priority="Medium",
                start_date=timezone.localdate(),
            )
        identifiers[sheet_row] = asset.asset_identifier
    return identifiers


def _create_or_get(create, find):
    """Create a category or type; if another request just created it, use that one."""
    try:
        with transaction.atomic():
            return create()
    except IntegrityError:
        existing = find()
        if existing is None:
            raise
        return existing


def _summary(parsed: ParsedWorkbook, plan: ImportPlan, identifiers: dict[SheetRow, str]) -> dict:
    sheet_order = {name: index for index, name in enumerate(parsed.sheets)}
    rejected = sorted(plan.rejected, key=lambda r: (sheet_order.get(r.sheet, len(sheet_order)), r.row))

    sheets = {name: {"name": name, "added": 0, "skipped": 0, "rejected": 0} for name in parsed.sheets}
    groups: dict[tuple, dict] = {}
    first_seen: dict[tuple, tuple] = {}
    for outcome, rows in (("added", plan.to_add), ("skipped", plan.skipped)):
        for sheet_row in rows:
            sheets[sheet_row.sheet][outcome] += 1
            type_key = (name_key(sheet_row.category), name_key(sheet_row.type_name))
            group = groups.setdefault(type_key, {
                "category": plan.category_names[type_key[0]],
                "type": plan.type_names[type_key],
                "added": 0,
                "skipped": 0,
            })
            group[outcome] += 1
            position = (sheet_order[sheet_row.sheet], sheet_row.row)
            first_seen[type_key] = min(first_seen.get(type_key, position), position)
    for rejection in rejected:
        sheets[rejection.sheet]["rejected"] += 1
    ordered_groups = [
        groups[key] for key in sorted(groups, key=first_seen.__getitem__) if groups[key]["added"] > 0
    ]

    flagged = [
        {
            "sheet": r.sheet,
            "row": r.row,
            "name": r.name,
            "asset_identifier": identifiers.get(r),
            "reason": ON_LOAN_FLAG,
        }
        for r in plan.to_add
        if r.on_loan
    ]
    return {
        "totals": {
            "rows": plan.total_rows,
            "added": len(plan.to_add),
            "skipped": len(plan.skipped),
            "rejected": len(rejected),
            "repairs": sum(r.status == Asset.Status.UNDER_MAINTENANCE for r in plan.to_add),
        },
        "categories_created": _cap(
            [plan.category_names[key] for key, category in plan.category_for.items() if category is None]
        ),
        "types_created": _cap([
            {"category": plan.category_names[key[0]], "name": plan.type_names[key]}
            for key, equipment_type in plan.type_for.items()
            if equipment_type is None
        ]),
        "sheets": _cap(list(sheets.values())),
        "groups": _cap(ordered_groups),
        "flagged": _cap(flagged),
        "rejected": _cap([{"sheet": r.sheet, "row": r.row, "reason": r.reason} for r in rejected]),
    }


def _cap(items: list) -> list:
    return items[:SUMMARY_LIST_LIMIT]
