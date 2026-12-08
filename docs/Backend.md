# Backend Implementation Guide

**Status:** Sections without a _Proposed_ label are agreed conventions and are binding. Items marked _Proposed_ and the [pending decisions](#9-pending-decisions) need team agreement first: when a task depends on one, raise it in the plan instead of implementing it silently.

This guide explains how to build a backend feature inside one Django app. It adds code-level conventions and does not repeat other documents:

| Topic | Source |
| --- | --- |
| Workflow, required checks, Git | [AGENTS.md](../AGENTS.md) |
| Stack, app boundaries, API conventions, auth concepts, deletion policy | [Architecture.md](Architecture.md) |
| Tables, constraints, business rules, roles | [database.md](database.md) |
| Setup, adding an endpoint, trying a protected endpoint | [README.md](README.md#adding-an-endpoint) |
| Definition of Done | [Quality.md](Quality.md) |

If this guide conflicts with `database.md` or `Architecture.md`, raise the conflict instead of choosing one silently.

## 1. Current state

- `inventory` provides authenticated category, equipment-type, and certification lookups and creation, equipment-type certification requirements, paginated asset listing/search, asset creation, asset detail/update endpoints, and a category summary list and per-category equipment-type list for the Categories page. Certification names are trimmed and unique ignoring case. Requirements belong to equipment types and are returned in type and asset representations. Asset status remains server-controlled; newly created assets start as `Available`. Technicians and Administrators can retire/reactivate assets and archive/restore assets through dedicated transactional endpoints; archive/restore changes only `is_deleted`, preserves operational status and history, and rejects assets with open loans or maintenance. Asset listing supports the Include Archived filter; restore is blocked while its equipment type or category is archived. These operations require no schema change. The inventory API also provides equipment availability analytics grouped by equipment type. Staff can add assets from an equipment spreadsheet; see [Record imports](#record-imports).
- `lending` provides the documented `Borrower` model, authenticated list/create/detail/update endpoints, and persistent reviewed damage incidents with edit auditing. `GET /api/borrowers/` returns active open-loan counts plus backend-calculated standing and provisional eligibility; a currently authorized borrower with no overdue open loans and fewer than three unresolved reviewed damage incidents is `eligible`, while missing authorization, overdue loans, or a damage restriction is `ineligible`. `unavailable` is reserved for unknown required borrower inputs when no known restriction already makes the borrower ineligible. `POST /api/borrowers/` manually registers a borrower (`is_manual_enrollment=True`) with unique `unb_id` validation across all rows, including soft-deleted records. The API exposes an effective `display_name`, imported username when available, `is_manual_enrollment`, the separate legacy negligent-damage boolean, eligibility, standing, open-loan count, unresolved reviewed incident count, warning level, and damage-based eligibility. `PATCH /api/borrowers/<borrower_id>/` updates `display_name`; legacy `first_name`/`last_name` payloads remain supported. `POST` and `PATCH` also accept `certification_ids`; on `PATCH` the list replaces the borrower's certifications, an empty list removes them all, and omitting it leaves them unchanged. Duplicate or unknown IDs return 400. The detail response lists the borrower's `certifications` as `{certification_id, name}`. Borrower-scoped damage-flag endpoints list history, record reviewed incidents, edit existing incidents, and resolve them with a reason. Only Technicians and Administrators may use these endpoints. Resolution records the authenticated staff member server-side; the API keeps `resolved_by` as the username and adds read-only `resolved_by_display_name`, using the full name when available and username otherwise. `POST /api/borrowers/annual-import/` validates and atomically reconciles the current annual authorization list; see [database.md](database.md#import-reporting-retention). The annual-list upload is available from the Import Records tab on `/import-export`, alongside the equipment spreadsheet import. Inventory and lending exports remain available on the Export Records tab. Checkout enforces current-list authorization plus existing overdue-loan and damage-based restrictions. Certification expiry rules remain pending client input; provisional `eligible` status does not verify required equipment certifications. The lending API also provides utilization, borrowing-summary, borrower-activity, and available-year analytics endpoints.
- `maintenance` provides role-protected maintenance record list/create/detail/update/completion endpoints and an active-technician lookup; creating and completing records update asset status transactionally.
- `lending` also provides loan listing and filtering via `GET /api/loans/`, checkout via `POST /api/loans/`, and active-loan expected return date changes via `PATCH /api/loans/<loan_id>/`. Equipment returns are processed through POST /api/loans/<loan_id>/return/.
- `users.User(AbstractUser)` is the custom `AUTH_USER_MODEL`; its required `role` stores `TECHNICIAN`, `FACULTY`, or `ADMINISTRATOR`. Django admin creation/edit forms expose the role, and `createsuperuser` prompts for it through `REQUIRED_FIELDS`. Existing accounts receive `ADMINISTRATOR` in migration `users.0002`; new accounts have no default role. Role assignment does not grant staff/superuser flags or Django permissions.
- DRF defaults are `SessionAuthentication` and `IsAuthenticated`. Inventory endpoints enforce the role policy in [database.md section 5](database.md#5-permissions-scope). The paginated asset list supports case-insensitive search across Asset ID and name, plus combined category and equipment-type filters.
- Analytics endpoints are read-only and require an authenticated session. The report endpoints live with the owning data: inventory owns availability; lending owns utilization and borrowing activity. They return JSON by default and generate `.xlsx` files on the server with the pinned `openpyxl` dependency when `export=xlsx` is requested.
- `/api/health/` is a plain Django view, so DRF authentication does not apply to it.
- The `users` app provides CSRF, login, logout, current-user, Technician profile/password, and Technician-account management endpoints for application-managed sessions (see [section 6](#6-authentication-endpoints)). Technician account creation, deactivation, and restoration are restricted to active Technicians; these operations preserve the existing account and its history, and deactivation protects the last active Technician.

## 2. App layout

### Borrower list and details

`GET /api/borrowers/` returns a page of 20 active borrowers. Search is a trimmed,
case-insensitive substring match across effective display name, legacy first and
last names, UNB ID, and imported username. The effective display name uses
saved `display_name`, then the combined legacy names, then the imported username.
The list exposes backend-calculated
`eligibility_status`, `standing`, and `active_loans_count`.

The optional `eligibility_status` values are `eligible`, `ineligible`, and
`unavailable`. Eligibility is provisional under currently implemented rules:
current annual-list authorization, no overdue open loans, and fewer than three
unresolved reviewed damage incidents produce `eligible`; missing authorization,
overdue equipment, or three or more such incidents produce `ineligible`.
`unavailable` is reserved for a required per-borrower input that is unknown
when no known restriction already makes the borrower ineligible.
This status does not include equipment-specific certification requirements and
must not be read as confirmation that a borrower holds the certifications
required by any particular equipment type. Checkout verifies those assignments
against the selected asset's equipment type on both the client and server.

The optional `standing` values are `good_standing`, `first_warning`,
`final_warning`, `restricted`, and `overdue`. Overdue takes precedence over
damage warning levels. `active_loans=has_loans|no_loans` counts only loans with
no `actual_return_date`; returned history is excluded. Search and all supplied
filters are combined before pagination, so `count` and page links reflect the
filtered queryset. Invalid nonempty filter values return 400.

`GET /api/borrowers/<borrower_id>/` and the response to `PATCH` include the
same eligibility, standing, and open-loan count fields as the list, along with
the identity, damage summary, and assigned certifications. Both endpoints use
the same restriction calculation; the detail response does not return
individual active/overdue loan details.

Borrower create and edit forms submit a single `display_name`. For new manual
borrowers, the complete unsplit display name is also stored in legacy
`first_name` and `last_name` is empty to satisfy compatibility with existing
consumers and database constraints. Editing `display_name` does not alter
existing legacy name fields. Older API clients may continue sending
`first_name`/`last_name`; these values remain preserved and are combined for the
effective name when no saved `display_name` exists. Annual imports never
overwrite `display_name` or either legacy name field.

### Issue #110: loan listing contract


`GET /api/loans/` returns an unpaginated JSON array ordered by `loan_id`.
Each item contains exactly `loan_id`, `asset_id`, `asset_identifier`,
`equipment_name`, `borrower_id`, `borrower_unb_id`, `borrower_name`,
`checkout_date`, `expected_return_date`, `actual_return_date`,
`return_condition`, and `status`. Asset identifier is `Asset.asset_identifier`;
equipment name is `Asset.name`; borrower UNB ID is `Borrower.unb_id`; borrower
name uses the effective borrower display name. Dates use
YYYY-MM-DD. Return date and condition are null for open loans; returned
conditions are `Intact` or `Damaged`.


The endpoint permits authenticated active Technicians and Administrators through
`LoanReadPermissions`; Faculty and unsupported roles are denied. Checkout and active-loan date changes use the same role checks.

Supported query parameters (combined with AND):

- `asset_id`: exact asset primary-key match that returns all lending history
  for that asset, including returned loans and history for retired or archived
  assets.
- `borrower_unb_id`: exact, trimmed UNB ID match that limits results to one
  borrower's full loan history, including active, overdue, and returned loans.
  It is independent of general text search and may be cleared in the Lending UI
  without clearing the other Lending filters.
- `status=on_loan|overdue|returned`: On Loan includes every open loan, including
  overdue loans. Overdue requires an open loan due before `timezone.localdate()`;
  returned requires a populated actual return date. The response status is mutually
  exclusive: returned first, otherwise overdue, otherwise on_loan. Due today is
  not overdue. A single business date is used throughout each request.
- `expected_return_from=YYYY-MM-DD` and `expected_return_to=YYYY-MM-DD`: inclusive
  expected-return bounds, individually or together. Invalid dates or reversed
  bounds return 400.
- `asset_status=available|on_loan|under_maintenance|retired`: filters the related
  asset's current stored status, independently of loan status. Overdue is not an
  asset status. Invalid loan or asset statuses return 400.
- `search`: trimmed, case-insensitive substring search across borrower first name,
  last name, full name, UNB ID, asset name, and asset identifier. Blank search
  applies no restriction.

Loan history remains visible when related borrowers, assets, types, or categories
are soft-deleted.
The configured timezone remains unchanged; the timezone decision below is pending.

### Issue #113: equipment checkout

`POST /api/loans/` accepts only `asset_id` (positive integer), `borrower_id`
(positive integer), and `expected_return_date` (YYYY-MM-DD). Unknown fields,
including `checkout_date`, return 400. The server sets checkout date with
`timezone.localdate()`. Due today is allowed; earlier dates return 400.

`LoanCheckoutSerializer` validates HTTP input. `checkout_asset()` in
`lending/services.py` owns the atomic transaction; `LoanList.create()` converts
missing records to 404 and `CheckoutRuleError` to field errors with 400.
The service locks the borrower first (the same row used by damage-flag services),
then the asset. It rejects soft-deleted borrowers, assets, types, and categories;
borrowers not present in the current annual roster; assets not Available;
existing open loans on the asset; borrower overdue open loans; and
damage-ineligible borrowers using `damage_flag_summary()`. It also compares
required certifications for the asset's equipment type with the borrower's
assigned certifications and returns the missing names when rejecting checkout.
This equipment-specific check does not apply expiry rules.
Only unresolved reviewed persistent incidents count: fewer than three permits
checkout; three or more denies it. The legacy boolean is not authoritative.

Loan insertion and setting `Asset.status = On_Loan` succeed or roll back together.
The existing `lending_loan_one_open_loan_per_asset` database constraint remains
unchanged; a violation of that specific constraint becomes a 400 asset error.
Unrelated integrity errors propagate. The checkout operation itself adds no
loan fields or constraints; current-roster authorization uses the annual roster
schema documented below.
A successful checkout returns 201 with the same twelve fields as the GET loan
representation, null return fields, and calculated `on_loan` status. GET search,
filters, ordering, and permissions remain unchanged. Session writes require CSRF.

**Issue #113 certification enforcement:** Certification and TypeCertification
are implemented in `inventory`, and BorrowerCertification in `lending`.
Checkout rejects a borrower who lacks any certification required by the
selected equipment type. Borrower `eligible` status remains separate and
provisional: it reflects only annual authorization, overdue loans, and reviewed
damage incidents. Annual-list membership remains required for checkout.
Issue #104's optional expiry date is not implemented: the schema has no expiry
column, so assignments stay until removed.

### Issue #122: certification catalog

`GET /api/certifications/` lists certification IDs and names to authenticated
application roles. `POST /api/certifications/` is limited to Technicians and
Administrators and accepts `{ "name": "WHMIS" }`. Names are trimmed, required,
and unique ignoring case; duplicate names return 400, including when concurrent
requests race.

The Assets form displays the catalog and lets Technicians add certification
names. Equipment-type requirements are described in the Issue #107 section
below; borrower assignments are described under `lending`, and expiry and
checkout enforcement are not implemented.

### Issue #107: equipment-type certification requirements

`GET /api/equipment-types/` and asset representations include
`required_certifications`, an array of `{certification_id, name}` records.
`GET /api/equipment-types/<type_id>/certifications/` returns the equipment-type
representation, and `PUT` replaces its requirement set with
`{ "certification_ids": [1, 2] }`. An empty list clears all requirements.
Duplicate IDs or unknown certifications return 400. Only Technicians and
Administrators can change requirements; authenticated Faculty can read them.

The Assets form lets Technicians and Administrators manage requirements for a
selected or newly created equipment type. Requirement links use the
`TypeCertification` composite primary key. This work builds on the catalog in
Issue #122; borrower assignments are described under `lending`, and expiry and
checkout enforcement are not implemented.

### Issues #83 and #86: annual borrower-list import and reconciliation

`POST /api/borrowers/annual-import/` accepts one comma-separated `.txt` or `.csv`
file with exact headers `ID,Username,Year`. It matches by UNB ID only, stores
imported usernames separately, and does not replace existing borrower names.
Year values must be between 1000 and 9999; unsupported years are reported as
row-level validation errors before reconciliation begins.
The year is the list identifier: a same-year successful import replaces the
current roster, a newer successful import supersedes it, and an older year is
rejected. Invalid uploads, including files with duplicate IDs or IDs for archived
borrowers, are rejected atomically with file/row errors. Existing borrowers and
their loan/damage history are retained; manually enrolled borrowers are
authorized only when included in the current roster. The importer serializes
concurrent imports and locks borrower records to coordinate with checkout.
Certification records and expiry rules are outside this feature pending client
input.

On success, the response retains the `year`, `created_count`, `existing_count`,
`authorized_count`, and `deauthorized_count` summary fields and adds
`newly_enrolled_borrowers`, `deauthorized_borrowers`, and
`borrowers_with_outstanding_loans`. Newly enrolled entries include `unb_id`,
effective `display_name`, and `record_created`, distinguishing a new borrower
record from an existing borrower newly authorized by this roster. Deauthorized
entries include `unb_id` and effective `display_name`. The outstanding-loan
list is limited to deauthorized borrowers and includes `active_loans_count`;
it counts every loan without an actual return date, including overdue loans,
and excludes returned loans. The Import & Export UI presents these lists in
collapsible sections with empty states and exact borrower-filtered Lending
links. Failed uploads return validation errors only and do not return success
reconciliation details.

### Issue #116: change an active loan's expected return date

`PATCH /api/loans/<loan_id>/` accepts exactly
`{"expected_return_date": "YYYY-MM-DD"}`. The field is required even for PATCH;
unknown fields return 400. Only non-overdue, unreturned loans can be extended.
The new expected return date must be strictly later than the current expected
return date. Loans due today may still be extended.

`LoanExtensionSerializer` validates input. `extend_loan()` uses an atomic
transaction, locks the Loan row with `select_for_update()`, applies the rules,
and saves only `expected_return_date`. The view maps a missing loan to 404 and
`LoanExtensionRuleError` to 400. Other loan fields and related asset/borrower
records remain unchanged; no schema change or migration is needed.

Only authenticated active Technicians and Administrators may PATCH, using the
existing loan role permission. Faculty, unsupported roles, inactive users, and
anonymous users are denied. Session writes retain CSRF protection. PUT is not
supported. Success returns 200 with the same twelve fields as `LoanListSerializer`
and status calculated using `timezone.localdate()`. Existing GET results and
filters immediately reflect the updated expected return date.

### Issue #97: return borrowed equipment

`POST /api/loans/<loan_id>/return/` accepts
`actual_return_date` (YYYY-MM-DD) and `return_condition`
(`Intact` or `Damaged`). Only authenticated active
Technicians and Administrators can process returns.

Missing loans return 404. Invalid input, duplicate returns,
and return dates before checkout return 400.

Returns update the loan and asset status atomically.
An intact return makes the asset Available. A damaged
return places the asset Under Maintenance.

The API returns the updated loan and a
`maintenance_required` boolean.

For damaged returns, the frontend opens the maintenance
record form with the equipment preselected. The maintenance
record is created separately after the technician completes
the form. Damage flags require separate review.

Each app uses only the files it needs:

| File | Contains |
| --- | --- |
| `models.py` | Fields, `TextChoices`, `Meta.constraints`, simple model properties. No multi-step workflows. |
| `serializers.py` | Input validation and output shape for the API. |
| `services.py` | Business operations that change several rows or must lock rows: checkout, return, starting and completing maintenance, retirement, reactivation, asset archive/restore, imports, and damage-flag record/edit/resolve operations. |
| `views.py` | HTTP layer only: permissions, parse input with a serializer, call the ORM or a service, return a response. |
| `permissions.py` | DRF permission classes for the app. |
| `urls.py` | Explicit `path()` entries for the app's resources. |
| `admin.py` | Django admin registration for local debugging. |
| `tests.py` | Tests for the app's behavior (see [section 8](#8-testing)). |

Cross-app imports are allowed where ownership requires them. For example, `lending.services` uses `inventory.models.Asset`. Keep the import in one direction where possible and do not move models to avoid an import.

## 3. Models, views, URLs, and serializers

### Models

- Name the primary key as [database.md](database.md#1-conventions) shows, for example `category_id = models.AutoField(primary_key=True)`. `users.User` keeps Django's default `id`. URLs capture the key as `pk`.
- Join models use `pk = models.CompositePrimaryKey(...)` over their foreign-key fields (for example, `type` and `certification` on `TypeCertification`). Django admin cannot register models with a composite primary key, so manage these links through the parent records.
- Reference users through `settings.AUTH_USER_MODEL`, for example the maintenance technician foreign key.
- Trim strings at every entry point before saving:
  - API: DRF `CharField` trims by default. The exception is a password field: use `trim_whitespace=False` to preserve the exact credential. Login usernames are trimmed.
  - Django admin: form fields strip whitespace by default.
  - Services and imports: call `normalize_text()` from `equipmanager/text.py`. Add this shared helper (not a business app) with the first model that has string fields:

    ```python
    def normalize_text(value: str) -> str:
        return value.strip()
    ```

- Add database constraints as the final guard. Name them `<app>_<model>_<purpose>`:

  ```python
  from django.db import models
  from django.db.models import Q
  from django.db.models.functions import Trim


  class Category(models.Model):
      category_id = models.AutoField(primary_key=True)
      name = models.CharField(max_length=255)
      name_key = models.CharField(max_length=255, default='', editable=False)
      is_deleted = models.BooleanField(default=False)

      class Meta:
          constraints = [
              models.UniqueConstraint(fields=('name_key',), name='inventory_category_name_key_unique'),
              models.CheckConstraint(
                  condition=Q(name=Trim('name')) & ~Q(name=''),
                  name='inventory_category_name_trimmed_nonempty',
              ),
          ]
  ```

  - Every required string gets the trimmed, nonempty `CheckConstraint`. Optional strings that default to `""` do not.
  - Category and EquipmentType names are unique by `name_key`, set in `save()` from `name_key()` in `equipmanager/text.py`. For `EquipmentType`, scope it to the category: `UniqueConstraint(fields=('category', 'name_key'), ...)`. Their `clean()` and the create serializers report the existing record by name.
  - Other case-insensitive values, such as asset IDs, use `UniqueConstraint(Lower(<column>), ...)`.
  - Do not add a condition to these unique constraints. Soft-deleted rows keep their names reserved.
  - Store the value with the case the user entered. Do not lowercase it.
  - Change Category and EquipmentType names through `save()` so `name_key` stays in step; do not use `QuerySet.update(name=...)` or `bulk_create` without `name_key`.

### Views

- Use DRF generic class-based views for plain resource CRUD: `ListCreateAPIView` and `RetrieveUpdateDestroyAPIView`.
- Loans and maintenance records are history and have no `DELETE` (see [section 5](#5-soft-deletion)). Use `ListCreateAPIView` and `RetrieveUpdateAPIView` for them, never `RetrieveUpdateDestroyAPIView`.
- Use an `APIView` for actions that are not simple CRUD, such as returning a loan or restoring a record.
- Name views after the resource: `CategoryList`, `CategoryDetail`, `LoanReturn`.
- Do not override `PUT` to mean a partial update. Use `PATCH` for partial updates.

### URLs

_Proposed_ resource paths, derived from `database.md` tables:

| App | Paths |
| --- | --- |
| `inventory` | `categories/`, `equipment-types/`, `assets/`, `certifications/` |
| `lending` | `borrowers/`, `loans/` |
| `maintenance` | `maintenance-records/` |
| `users` | `auth/`, `users/` |

- Detail routes use `<int:pk>/`, for example `assets/<int:pk>/`.
- Actions are `POST` sub-paths of the record, for example `loans/<int:pk>/return/` and `categories/<int:pk>/restore/`.
- Creating a loan (`POST /api/loans/`) is the checkout operation.
- Every path must be unique across all four apps because they share `/api/`.

### Serializers

- Use `ModelSerializer` for resources. List `fields` explicitly; never use `fields = '__all__'`.
- Mark server-controlled fields as read-only: the primary key, `status`, `is_deleted`, loan return fields, and maintenance end dates.
- Use a separate small serializer for an action's input, for example `LoanReturnSerializer` with `return_condition` and `actual_return_date`.
- DRF `CharField` trims whitespace and rejects blank values by default. Keep both defaults for required strings (see [Models](#models)).
- Check uniqueness in the serializer against **all** rows, including soft-deleted ones, using the scope `database.md` defines for each field:
  - `Category.name`: `Category.find_conflict(name)`, which matches by normalized name key across the whole table.
  - `EquipmentType.name`: `EquipmentType.find_conflict(category_id, name)`, which matches by normalized name key within the same category only. The same type name may exist in another category.
  - `Certification.name`: `name__iexact` across the whole table.
  - `Asset.asset_identifier`: generated by `Asset.save()` through `reserve_asset_identifiers()`, which skips IDs that already exist ignoring case. Clients cannot send it. Use `reserve_asset_identifiers(count)` to get IDs for many assets at once, for example in an import.
- Keep the database constraint as the final guard. Two concurrent requests can both pass the serializer check, so any view that saves directly (including generic CRUD views) must wrap the save in `transaction.atomic()`, catch `IntegrityError` from that unique constraint, and raise a DRF `ValidationError` so the race returns `400`, not `500`.

## 4. Business logic and transactions

Rules from [database.md section 4](database.md#4-operating-rules) live in `services.py` so the API, admin actions, and imports apply them the same way.

- Write services as functions with keyword-only arguments.
- Use `@transaction.atomic` on every service that writes more than one row.
- Lock the rows being checked with `select_for_update()` inside the transaction.
- When persistent damage-incident editing is implemented, record the authenticated technician, server-generated edit timestamp, and changed fields in audit history in the same transaction as the incident update. Do not accept the editor identity or timestamp from the client.
- Damage-flag services lock the borrower row before modifying incident state. This serializes count-changing operations for a borrower; checkout uses the same borrower lock before checking standing.
- Services do not use HTTP-layer exceptions. DRF `ValidationError` and `Http404` are only converted to responses inside DRF views, so admin actions and imports would get a `500` or an unhandled traceback. Instead:
  - _Proposed:_ raise `BusinessRuleError` for rule violations. It is a small exception class in `equipmanager/exceptions.py` (shared configuration, not a business app) that carries a field-to-messages dict.
  - Let `Model.DoesNotExist` propagate for a missing record.
  - The view converts `BusinessRuleError` to DRF `ValidationError` (`400`) and `DoesNotExist` to `NotFound` (`404`). Admin actions and imports catch the same exceptions and report the failing record or row.
- Validate inputs the database also checks, such as date ordering, before writing. Check constraints are the final guard, not the source of user-facing messages.
- Catch `IntegrityError` only for the constraint you expect, such as "one open loan per asset", and convert it to `BusinessRuleError`. Identify it by constraint name and re-raise anything else, so other violations are not reported with the wrong message. A race must not become a `500`.
- Use `timezone.localdate()` for business dates such as "today" for checkout and overdue checks. With `USE_TZ = True`, `timezone.now().date()` is the UTC date, whatever `TIME_ZONE` is set to.

```python
# lending/services.py (illustrative)
from django.db import IntegrityError, transaction

from equipmanager.exceptions import BusinessRuleError
from inventory.models import Asset

from .models import Loan

OPEN_LOAN_CONSTRAINT = 'lending_loan_one_open_loan_per_asset'  # name= on the UniqueConstraint


@transaction.atomic
def checkout_asset(*, asset_id, borrower, checkout_date, expected_return_date):
    # Raises Asset.DoesNotExist; the view turns it into 404.
    asset = (
        Asset.objects.select_for_update(of=('self',))
        .select_related('type__category')
        .get(pk=asset_id)
    )
    if (
        asset.is_deleted
        or asset.type.is_deleted
        or asset.type.category.is_deleted
        or asset.status != Asset.Status.AVAILABLE
    ):
        raise BusinessRuleError({'asset': ['This asset is not available for checkout.']})
    if expected_return_date < checkout_date:
        raise BusinessRuleError({'expected_return_date': ['Must be on or after the checkout date.']})
    # ... borrower standing and certification checks from database.md ...
    try:
        loan = Loan.objects.create(
            asset=asset,
            borrower=borrower,
            checkout_date=checkout_date,
            expected_return_date=expected_return_date,
        )
    except IntegrityError as exc:
        constraint = getattr(getattr(exc.__cause__, 'diag', None), 'constraint_name', None)
        if constraint == OPEN_LOAN_CONSTRAINT:
            raise BusinessRuleError({'asset': ['This asset already has an open loan.']}) from exc
        raise
    asset.status = Asset.Status.ON_LOAN
    asset.save(update_fields=['status'])
    return loan
```

The view validates input with a serializer, calls the service, converts its exceptions as above, and returns the result serialized with the resource serializer and `201 Created`.

## 5. Soft deletion

Applies to `Category`, `EquipmentType`, `Asset`, `Borrower`, and the user model (see pending decisions), as listed in `database.md`.

_Proposed_ implementation:

- Add a shared queryset in `equipmanager/soft_delete.py` when the first soft-deletable model is built. It is an abstract helper, not a business app.

  ```python
  from django.db import models


  class SoftDeleteQuerySet(models.QuerySet):
      def active(self):
          return self.filter(is_deleted=False)

      def deleted(self):
          return self.filter(is_deleted=True)
  ```

- Models declare `objects = SoftDeleteQuerySet.as_manager()`. The default manager still returns every row, so uniqueness checks, restores, and history lookups see deleted records. Views must call `.active()` explicitly; tests must cover that deleted records are hidden.
- `DELETE /api/<resource>/<pk>/` sets `is_deleted = True` and returns `204`. Override `perform_destroy`; never call `instance.delete()`.
- Check the dependency rules in `database.md` before deleting, for example a category with active types cannot be deleted.
- `POST /api/<resource>/<pk>/restore/` clears `is_deleted`. Restoring never creates a new row.
- `database.md` does not say what happens when the parent of the record being restored is still soft-deleted, for example restoring a type whose category is deleted. Until that is decided (see [pending decisions](#9-pending-decisions)), reject that restore with `400` so a deleted category never ends up with an active type.
- For users, soft deletion must also block login. See [section 6](#6-authentication-endpoints).
- _Proposed:_ `GET /api/<resource>/?deleted=true` lists soft-deleted records for users allowed to restore them.
- In `admin.py`, disable deletion for soft-deletable models by returning `False` from `has_delete_permission`. Admin deletion would bypass the policy.

Loans and maintenance records are history. They have no `DELETE` endpoint.

Asset archive and restore are implemented as `POST /api/assets/<asset_id>/archive/`
and `POST /api/assets/<asset_id>/restore/`, not as physical deletion or the generic
proposed `DELETE` shape. Technicians and Administrators may archive an Available
or Retired asset only when it has no open loan or maintenance record. Both actions
use a transaction and lock the asset row. Archive changes only `is_deleted`;
restore clears that flag only, preserves the prior operational status, and rejects
the request until the equipment type and category are active. The normal asset
list excludes deleted assets and assets under deleted parents. `deleted=all`
includes archived assets (including ones under archived parents) so users can
inspect them and see why restoration is unavailable; `deleted=true` lists archived
assets only. Asset representations expose the archive state of the asset and its
equipment type/category.

## 6. Authentication endpoints

Implemented in `users/views.py`, `users/serializers.py`, and `users/urls.py`. Responses are not cacheable.

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/auth/csrf/` | Public. Sets the `csrftoken` cookie and returns the token. |
| `POST` | `/api/auth/login/` | Public, CSRF-protected. Body `{username, password}`. Returns `200` with the current user or `400` for invalid credentials. |
| `POST` | `/api/auth/logout/` | Public, CSRF-protected, idempotent. Ends the session. Returns `204`, including when already signed out. |
| `GET` | `/api/auth/me/` | Returns the current user, or `403` when not logged in. |
| `GET`, `PATCH` | `/api/auth/profile/` | Active Technician only. Reads or updates the signed-in Technician's first name, last name, and email. Username and role are read-only. |
| `POST` | `/api/auth/password/change/` | Active Technician only, CSRF-protected. Requires current password, new password, and confirmation; preserves the current session and invalidates other sessions. |
| `POST` | `/api/auth/password/reset/` | Public, CSRF-protected. Accepts `{email}` and always returns the same `202` message; emails a one-time link only for an active Technician with that email. |
| `POST` | `/api/auth/password/reset/confirm/` | Public, CSRF-protected. Accepts `{uid, token, new_password, confirm_password}`; invalid or expired links return a generic error. |
| `GET` | `/api/technicians/` | Active Technician only. Lists all Technician accounts, including inactive accounts, with account status. |
| `POST` | `/api/technicians/` | Active Technician only, CSRF-protected. Creates an active Technician with `{username, first_name, last_name, email, password, confirm_password}`. |
| `POST` | `/api/technicians/<user_id>/deactivate/` | Active Technician only, CSRF-protected. Deactivates another Technician without deleting their account or history; self-deactivation and deactivation of the last active Technician are blocked. |
| `POST` | `/api/technicians/<user_id>/restore/` | Active Technician only, CSRF-protected. Reactivates the existing Technician account without changing its credentials or history. |

Notes for the implementation:

- Login and current-user responses contain `id`, `username`, `first_name`, `last_name`, `email`, `role`, and `role_label`. Role fields are read-only. The CSRF response is `{csrfToken}`.
- Missing/blank login fields return DRF field errors with `400`. Unknown users, wrong passwords, inactive accounts, and active failed-login cooldowns receive the same `400` response: `{"non_field_errors": ["Incorrect username or password."]}`. Password whitespace is significant. Missing/invalid CSRF tokens and untrusted origins receive `403`.
- Login protection allows five failed attempts in a 15-minute window per normalized username and client IP, then denies sign-in for 15 minutes. Successful sign-in clears that bucket. The database stores only an HMAC bucket key, not the username or IP. Run `python manage.py prune_expired_login_windows` daily to remove expired records.
- Technician account creation uses Django's `create_user()` password hashing and the configured Django password validators. The management API never accepts a role or Django staff/superuser flags from the client; it always assigns the Technician role. Username duplicates are checked case-insensitively.
- Account deactivation sets `is_active = False`; it does not delete the user or related lending/maintenance history. A transaction locks the active Technician rows before enforcing the last-active-Technician rule. A Technician cannot deactivate their own account. The management list includes inactive Technician accounts.
- Account restoration sets `is_active = True` on the existing Technician account. It does not create a duplicate or change the account's credentials or related history; repeating the operation leaves the account active.
- Run `python manage.py create_initial_technician` once during deployment to create the first EMS Technician. It prompts interactively for the username, name, email, and password; credentials must not be supplied as command-line arguments. It refuses to run while an active Technician already exists. Keep server-shell access restricted; emergency recovery must be performed by an authorized deployment operator after confirming there is no active Technician account.
- Sessions expire after 30 minutes of inactivity. `SESSION_SAVE_EVERY_REQUEST` refreshes the inactivity deadline on each request. Password-reset links expire after one hour and become invalid immediately after use.
- Configure `FRONTEND_BASE_URL` and SMTP `EMAIL_*` variables in the local or deployment environment to deliver reset links. Never use the console email backend outside isolated tests because it prints bearer reset links.

- Use `django.contrib.auth.authenticate()` and `login()`. Do not write password handling.
- DRF skips CSRF checks for anonymous requests, and `APIView.as_view()` returns a CSRF-exempt view. Putting `@csrf_protect` on the class, on `post()`, or around `as_view()` in `urls.py` does **not** work. Use `@method_decorator(csrf_protect, name='dispatch')` on the login view class, and test it with `APIClient(enforce_csrf_checks=True)`.
- `login()` rotates the CSRF token. The frontend must fetch a new token after logging in.
- Inactive users (`is_active = False`) cannot log in. Use this to revoke access for temporary staff.
- The current model has no `is_deleted` field. Revocation uses `is_active`; Django also rejects inactive users on subsequent session-authenticated requests. Future user soft deletion must block login and active sessions; whether to introduce `is_deleted` remains a [pending decision](#9-pending-decisions).
- Session configuration and frontend behavior:
  - `CORS_ALLOW_CREDENTIALS = True`.
  - `CSRF_TRUSTED_ORIGINS` is a comma-separated environment variable documented in `.env.example`; when omitted it defaults to `CORS_ALLOWED_ORIGINS`.
  - Frontend requests use `credentials: 'include'` and send the `X-CSRFToken` header on `POST`, `PATCH`, and `DELETE`.
  - Login/logout obtain a CSRF token immediately before submission. Login fetches a refreshed token after Django rotates it. Existing asset writes use the current CSRF cookie.
  - `AuthProvider` checks `/auth/me/` at startup. A business request with `403` triggers a background session recheck without replaying the operation. A valid session retains the page's permission/CSRF error; an anonymous session returns to login.
  - Profile and password self-service APIs, Settings, and technician-account navigation are restricted to active Technicians. Other page-role rules remain unchanged.
  - `users/tests.py` uses `APIClient(enforce_csrf_checks=True)` for authentication, inactive accounts, token rotation, origins, and revocation coverage.
  - `users/tests.py` also covers Technician-only account management, validation, hashed passwords, deactivation, restoration, and last-active protection.

## 7. Permissions

- Every view keeps authentication on. A public view must set `permission_classes = [AllowAny]` and explain why in a comment.
- `users.User.role` stores the approved application role. Do not use Django Groups or role labels as a substitute for endpoint checks. Django admin staff/superuser flags remain separate from application roles.
- Inventory CRUD and lookup views use `users.permissions.InventoryRolePermissions`. All three roles can read inventory; only Technicians and Administrators can create, change, or delete inventory. Unsupported roles and methods are denied. Add role-specific checks to future endpoints according to [database.md section 5](database.md#5-permissions-scope).
- Do not use plain `DjangoModelPermissions` for these role checks. Its default read behavior would not enforce the Faculty-only-inventory boundary.
- Actions that are not CRUD use dedicated custom permission classes or checks for their business operation, such as returning a loan.
- Record exports use `users.permissions.StaffRolePermissions` (active Technicians and Administrators only).

## 8. Testing

- Put an app's feature tests in its `tests.py`. When the file grows too large, replace it with a `tests/` package of `test_*.py` files.
- Keep project-wide tests (health, settings, auth defaults) in `server/equipmanager/tests/`.
- Use `rest_framework.test.APIClient` and log in with `force_login(user)`. Create test data with the ORM in pytest fixtures. _Proposed:_ share common fixtures in `server/equipmanager/conftest.py`. No new test libraries without team approval.
- The test client skips CSRF checks by default. Auth tests must use `APIClient(enforce_csrf_checks=True)` to cover CSRF.

Each endpoint needs tests for:

1. Anonymous request returns `403`.
2. A user without the permission returns `403`, for reads as well as writes. A user with it succeeds.
3. Invalid input returns `400` with the field error.
4. The business rules from `database.md` that apply to it, including rejected state changes.
5. Soft-deleted records are hidden from lists and blocked from new operations. Restore works.
6. A failed multi-step operation leaves no partial writes.
7. Database constraints reject invalid states directly, for example a second open loan for the same asset raises `IntegrityError`. pytest-django runs each test in a transaction, and a failed statement aborts it, so wrap the failing write in its own savepoint:

   ```python
   with pytest.raises(IntegrityError), transaction.atomic():
       Loan.objects.create(...)
   ```

8. For checkout, return, maintenance, retirement, reactivation, archive, and restore: concurrent state changes must use row locks and transactions as `database.md` section 6 requires. Use `@pytest.mark.django_db(transaction=True)` for concurrency regressions that need independent requests and connections.

## 9. Pending decisions

| Decision | Options | Blocks |
| --- | --- | --- |
| Remaining `SystemUser` fields | `role` is implemented directly on `users.User`. Decide the mapping of `name`/`unb_id` and remaining fields to `users.User` or a profile with a one-to-one link. Either way, SystemUser is implemented on `users.User` and foreign keys use `settings.AUTH_USER_MODEL` | Permissions, user management |
| `TIME_ZONE` | Currently `UTC`. `America/Moncton` matches the Shop. Under UTC the date rolls over at 8 p.m. local time in AST and 9 p.m. in ADT, so loans may show as overdue a day early. Loan and analytics date cutoffs use `timezone.localdate()` and therefore follow the configured value. | Loan due-date behavior |
| User soft deletion vs `is_active` | Keep both flags and set `is_active = False` whenever `is_deleted = True` (current guidance), or use `is_active` as the users' only soft-delete flag and update `database.md` | User management, login |
| Restoring a child of a soft-deleted parent | Reject the restore until the parent is restored (current guidance), or restore the parent automatically | Restore endpoints |
| Service error handling | Views convert `BusinessRuleError` per view (current guidance), or a custom DRF exception handler in shared settings | Every service-backed endpoint |
| Pagination | The asset list sets `PageNumberPagination` (20 per page) on its view. Open: make it the global DRF default, or keep it per view | All list endpoints |
| Filtering and search | Manual query parameters (proposed), or add `django-filter` | List endpoints |
| UI design fields not in the schema | Overall borrower eligibility and terms, maintenance notes, who may archive, changing an asset's category or type, and the asset archived view and status filter. Damage incident history and damage-based warnings are implemented separately; overall eligibility awaits Loan integration. See [UI-Design.md §7](UI-Design.md#7-where-the-design-differs-from-the-data-model) | Asset, borrower, loan, and maintenance features |
| Resource names | `assets/` (matches `database.md`) vs `equipment/` (Architecture.md examples) | URLs, frontend routes. Once decided, also update the examples in `docs/README.md` ("Adding an Endpoint", "Trying a Protected Endpoint") and the comment in `inventory/urls.py` |

Update this guide when a decision is made or when the first feature establishes a pattern, and link to that feature's code as the reference example.


## Analytics reporting

The `/analytics` page uses the aggregate endpoints below and its multi-report
export dialog. The earlier per-asset, borrowing-summary, and named-borrower APIs
remain available for compatibility at `/api/analytics/utilization/`,
`/api/analytics/borrowing/`, and `/api/analytics/borrowers/`, alongside
`/api/analytics/years/` and `/api/analytics/availability/` (including their
`export=xlsx` behavior). Their helpers live in each app's `analytics_reports.py`;
the page's calculations live in `analytics.py`. These contracts have different
response shapes. The page uses `/api/analytics/availability-summary/` to avoid
changing the existing availability contract. Named-borrower APIs can return
identities; the page and its multi-report export return aggregate counts only.

Analytics is read-only and available to active Technicians, Faculty, and
Administrators using Django session authentication. Inventory owns
`GET /api/analytics/availability-summary/`; lending owns `GET /api/analytics/options/`
and `GET /api/analytics/lending/`. Lending also owns the read-only multi-report
workbook endpoint `GET /api/analytics/exports/`.

- Options return category/type identifiers and names (including archived lookup
  choices), and checkout years plus the current business year.
- Availability groups current assets by equipment type, includes retired assets,
  and excludes deleted assets/types/categories. It accepts positive integer
  `category_id` and `equipment_type_id`; a year does not change this snapshot.
- Lending accepts those filters, `year` (1–9999, default current business year),
  and `report=utilization|borrowing|borrowers`. Filters combine with AND. Unknown
  IDs return empty results; malformed values return DRF 400 errors.
- Year selects loans checked out in that calendar year, excluding future
  checkouts. Historical reports preserve loans with archived related records.
- Utilization reports elapsed loan days by equipment type, not a percentage.
  Borrowing reports twelve monthly checkout counts. Borrower activity groups
  borrowers into 1, 2–5, 6–10, and 11+ loans; no names or borrower IDs are returned.
- Transactions count the selected loans. Loan days sum calendar-date differences
  from checkout to actual return, or the business date for open loans. Same-day
  loans contribute zero days. Average duration includes open loans. Loan days
  can extend beyond the checkout year. Overdue rate is the percentage returned
  late or still open after their due date; due today is not overdue.
- Business dates use `timezone.localdate()` and the existing configured timezone.
  This change does not resolve the separate shop-timezone decision.

### Excel export

`GET /api/analytics/exports/` accepts repeated `reports` parameters with values
`availability`, `utilization`, `borrowing`, or `borrowers`. At least one unique
report is required. `scope=current` (default) applies the category, equipment-type,
and checkout-year filters above. `scope=all` ignores those filters and includes
all checkout years through the business date. Availability remains a current
inventory snapshot in either scope.

Django generates one `.xlsx` workbook using pinned `openpyxl==3.1.5`. Each
selected report gets a worksheet. An Export details worksheet includes the
generation timestamp, business date/timezone, filters, lending summary metrics,
and calculation definitions. Exports reuse the page's reporting helpers; borrower
data remains aggregated for every role. Empty reports retain headers and include
a note in Export details. All user-supplied strings are written as literal text.
The endpoint has the same active-role/session permissions as the reporting APIs,
does not mutate records, and returns `Cache-Control: no-store`.

## Record exports

`GET /api/assets/export/` and `GET /api/loans/export/` download one-sheet `.xlsx`
workbooks for the Import & Export page. Both use `users.permissions.StaffRolePermissions`:
only active Technicians and Administrators may download them. Both build the file with
`equipmanager.excel.excel_response()`, which writes text that starts with `=`, `+`, `-`,
or `@` as literal text, and both return `Cache-Control: no-store`. Neither accepts filters.

- **Inventory** (`inventory/exports.py`, sheet `Inventory`, file `ems-inventory-<date>.xlsx`):
  one row per asset whose asset, equipment type, and category are not soft-deleted,
  including Retired assets, ordered by Asset ID. Columns: Asset ID, Name, Serial Number,
  Category, Equipment Type, Acquisition Date, and Status (display label).
- **Lending records** (`lending/exports.py`, sheet `Lending Records`, file
  `ems-lending-records-<date>.xlsx`): one row per loan, including loans whose asset or
  borrower is soft-deleted, newest checkout first. Columns: Loan ID, Asset ID,
  Equipment Name, Borrower UNB ID, Borrower Name, Checkout Date, Expected Return Date,
  Actual Return Date, Return Condition, and Loan Status. Loan Status is `Completed` when
  an actual return date exists, `Overdue` when the expected return date is before the
  business date, and `Active` otherwise.

## Record imports

`POST /api/assets/import/validate/` previews an equipment spreadsheet import and saves
nothing (`200`). `POST /api/assets/import/` runs it (`201`). Both use
`users.permissions.StaffRolePermissions` and take a multipart `file` (`.xlsx`) and an
optional `repair_technician_id`. Errors are `400 {"file": [...]}` or
`400 {"repair_technician_id": [...]}`. Both return the same summary: totals, created
categories and types, per-sheet and per-category-and-type counts, On loan rows, and
rejected rows.

- `inventory/imports.py` holds the parser (`parse_workbook`), the planner (`plan_import`)
  and the service (`run_import`).
- Headers ignore case and spacing. Required: `Type` (or `Equipment Type`), `Name`,
  `Status`. Optional: `Category`, `Serial Number`, `Acquisition Date` (or
  `Aquired`/`Acquired`). Other columns, including `Asset ID` and Borrower, Check-out and
  Return, are never read. The client's equipment list and the inventory export both import.
- A row's category is its `Category` cell, which is then required; without that column,
  the sheet name is the category.
- Statuses: Available; On loan; In Repair or Under maintenance; Retired (case, spaces and
  underscores ignored).
- Categories and types are matched with `Category.find_conflict` and
  `EquipmentType.find_conflict`. An archived match rejects its rows.
- Rows are grouped by category, type, name and serial number (both ignoring case) and
  acquisition date. Existing
  assets in the group, of any status and archived ones included, are counted; only the
  last rows beyond that count are added.
- Row-level rejections do not prevent valid rows from being imported. The write phase
  is atomic and holds the advisory lock `IMPORT_LOCK_KEY` (80001), so a write failure
  rolls back the import and concurrent imports run one at a time.
- In Repair and Under maintenance rows are created through `maintenance.services.start_maintenance` (Repair,
  Medium, today) for `repair_technician_id`, which must be an active Technician and is
  required when the import adds such rows.
- Limits: 5 MB, 5,000 data rows; summary lists show at most 500 entries (totals are exact).
