import csv
import io
from collections import defaultdict
from dataclasses import dataclass
from pathlib import PurePath

from django.db import connection, transaction
from django.db.models import Count, OuterRef, Subquery
from django.utils import timezone

from .models import (
    AnnualBorrowerRoster,
    AnnualBorrowerRosterEntry,
    Borrower,
    Loan,
    borrower_display_name,
)

ANNUAL_ROSTER_IMPORT_LOCK = (4103, 83)


class AnnualBorrowerImportError(Exception):
    def __init__(self, errors):
        self.errors = errors
        super().__init__("The annual borrower list could not be imported.")


@dataclass(frozen=True)
class AnnualBorrowerRow:
    line_number: int
    unb_id: str
    username: str
    year: int


def parse_annual_borrower_roster(*, file_name, content):
    extension = PurePath(file_name).suffix.lower()
    if extension not in {".txt", ".csv"}:
        raise AnnualBorrowerImportError(
            {"file": ["Upload a .txt or .csv file."]}
        )

    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise AnnualBorrowerImportError(
            {"file": ["The file must use UTF-8 text encoding."]}
        ) from error

    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    try:
        headers = next(reader)
    except StopIteration as error:
        raise AnnualBorrowerImportError({"file": ["The file is empty."]}) from error
    except csv.Error as error:
        raise AnnualBorrowerImportError(
            {"file": ["The CSV structure is invalid."]}
        ) from error

    if headers != ["ID", "Username", "Year"]:
        raise AnnualBorrowerImportError(
            {"file": ["Use the exact headers ID,Username,Year in that order."]}
        )

    row_errors = defaultdict(list)
    rows = []
    seen_ids = {}
    seen_years = set()

    try:
        for values in reader:
            line_number = reader.line_num
            if not values or all(not value.strip() for value in values):
                continue
            if len(values) != 3:
                row_errors[line_number].append(
                    "Provide exactly ID, Username, and Year."
                )
                continue

            unb_id, username, year_text = (value.strip() for value in values)
            if not unb_id:
                row_errors[line_number].append("ID is required.")
            elif len(unb_id) > 100:
                row_errors[line_number].append("ID must be at most 100 characters.")
            elif unb_id in seen_ids:
                row_errors[line_number].append(
                    f"ID duplicates the entry on line {seen_ids[unb_id]}."
                )
                row_errors[seen_ids[unb_id]].append(
                    f"ID is duplicated on line {line_number}."
                )
            else:
                seen_ids[unb_id] = line_number

            if not username:
                row_errors[line_number].append("Username is required.")
            elif len(username) > 255:
                row_errors[line_number].append(
                    "Username must be at most 255 characters."
                )

            if len(year_text) != 4 or not year_text.isascii() or not year_text.isdigit():
                row_errors[line_number].append("Year must be a four-digit year.")
            else:
                year = int(year_text)
                if not 1000 <= year <= 9999:
                    row_errors[line_number].append(
                        "Year must be between 1000 and 9999."
                    )
                else:
                    seen_years.add(year)
                    rows.append(
                        AnnualBorrowerRow(
                            line_number=line_number,
                            unb_id=unb_id,
                            username=username,
                            year=year,
                        )
                    )
    except csv.Error as error:
        raise AnnualBorrowerImportError(
            {"file": ["The CSV structure is invalid."]}
        ) from error

    if len(seen_years) > 1:
        for row in rows:
            row_errors[row.line_number].append(
                "All rows in a file must use the same Year."
            )
    if row_errors:
        raise AnnualBorrowerImportError(
            {
                "rows": [
                    {"line": line, "errors": errors}
                    for line, errors in sorted(row_errors.items())
                ]
            }
        )
    if not rows:
        raise AnnualBorrowerImportError(
            {"file": ["The file must contain at least one valid data row."]}
        )

    return rows[0].year, rows


@transaction.atomic
def import_annual_borrower_roster(*, file_name, content, technician):
    year, rows = parse_annual_borrower_roster(file_name=file_name, content=content)

    # The advisory lock also serializes first imports, when there is no roster or
    # borrower row available for select_for_update() to lock.
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s, %s)",
            ANNUAL_ROSTER_IMPORT_LOCK,
        )

    # Serialize reconciliation against checkout. Checkout locks the borrower
    # before checking current-list membership.
    locked_borrowers = list(
        Borrower.objects.select_for_update().order_by("borrower_id")
    )
    borrowers_by_unb_id = {borrower.unb_id: borrower for borrower in locked_borrowers}
    existing_rows = [
        row for row in rows if row.unb_id in borrowers_by_unb_id
    ]
    archived_rows = [
        {"line": row.line_number, "errors": ["This borrower is archived."]}
        for row in existing_rows
        if borrowers_by_unb_id[row.unb_id].is_deleted
    ]
    if archived_rows:
        raise AnnualBorrowerImportError({"rows": archived_rows})

    current_roster = (
        AnnualBorrowerRoster.objects.select_for_update()
        .filter(is_current=True)
        .first()
    )
    if current_roster and year < current_roster.year:
        raise AnnualBorrowerImportError(
            {
                "file": [
                    (f"Year {year} is older than the current annual list "
                     f"({current_roster.year}).")
                ]
            }
        )

    previous_borrower_ids = set()
    if current_roster:
        previous_borrower_ids = set(
            current_roster.entries.values_list("borrower_id", flat=True)
        )

    borrowers_for_rows = []
    created_count = 0
    created_borrower_ids = set()
    for row in rows:
        borrower = borrowers_by_unb_id.get(row.unb_id)
        if borrower is None:
            borrower = Borrower.objects.create(
                unb_id=row.unb_id,
                first_name="",
                last_name="",
                is_manual_enrollment=False,
            )
            borrowers_by_unb_id[row.unb_id] = borrower
            created_count += 1
            created_borrower_ids.add(borrower.pk)
        borrowers_for_rows.append((borrower, row.username))

    if current_roster and current_roster.year == year:
        roster = current_roster
        roster.imported_by = technician
        roster.imported_at = timezone.now()
        roster.save(update_fields=["imported_by", "imported_at"])
        roster.entries.all().delete()
    else:
        if current_roster:
            current_roster.is_current = False
            current_roster.save(update_fields=["is_current"])
        roster = AnnualBorrowerRoster.objects.create(
            year=year,
            imported_by=technician,
            is_current=True,
        )

    AnnualBorrowerRosterEntry.objects.bulk_create(
        [
            AnnualBorrowerRosterEntry(
                annual_roster=roster,
                borrower=borrower,
                username=username,
            )
            for borrower, username in borrowers_for_rows
        ]
    )

    current_borrower_ids = {borrower.pk for borrower, _ in borrowers_for_rows}
    newly_enrolled_borrowers = [
        {
            "unb_id": borrower.unb_id,
            "display_name": borrower_display_name(
                borrower,
                imported_username=username,
            ),
            "record_created": borrower.pk in created_borrower_ids,
        }
        for borrower, username in borrowers_for_rows
        if borrower.pk not in previous_borrower_ids
    ]
    deauthorized_borrower_ids = previous_borrower_ids - current_borrower_ids
    latest_imported_username = AnnualBorrowerRosterEntry.objects.filter(
        borrower_id=OuterRef("pk")
    ).order_by("-annual_roster__year").values("username")[:1]
    deauthorized_borrowers = list(
        Borrower.objects.filter(pk__in=deauthorized_borrower_ids)
        .annotate(imported_username=Subquery(latest_imported_username))
        .order_by("borrower_id")
    )
    deauthorized_details = [
        {
            "unb_id": borrower.unb_id,
            "display_name": borrower_display_name(
                borrower,
                imported_username=borrower.imported_username or "",
            ),
        }
        for borrower in deauthorized_borrowers
    ]
    open_loan_counts = dict(
        Loan.objects.filter(
            borrower_id__in=deauthorized_borrower_ids,
            actual_return_date__isnull=True,
        )
        .values("borrower_id")
        .annotate(active_loans_count=Count("loan_id"))
        .values_list("borrower_id", "active_loans_count")
    )
    borrowers_with_outstanding_loans = [
        {
            **detail,
            "active_loans_count": open_loan_counts[borrower.pk],
        }
        for borrower, detail in zip(
            deauthorized_borrowers,
            deauthorized_details,
            strict=True,
        )
        if borrower.pk in open_loan_counts
    ]

    return {
        "year": year,
        "created_count": created_count,
        "existing_count": len(rows) - created_count,
        "authorized_count": len(current_borrower_ids),
        "deauthorized_count": len(deauthorized_borrower_ids),
        "newly_enrolled_borrowers": newly_enrolled_borrowers,
        "deauthorized_borrowers": deauthorized_details,
        "borrowers_with_outstanding_loans": borrowers_with_outstanding_loans,
    }
