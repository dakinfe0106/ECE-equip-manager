# EMS Database Schema

**Project:** UNB ECE Equipment Management System (SWE4103, Fall 2026)
**Database:** PostgreSQL ·
**Purpose:** Shared schema and implementation reference for developers and coding agents.

## 1. Conventions

- Primary keys: use the name shown in each table (for example `category_id`), declared as `models.AutoField(primary_key=True)` (`int`). Join tables use a composite primary key of their two foreign keys. SystemUser uses the `id` of `users.User` (see [SystemUser](#systemuser)).
- Foreign keys: required (`null=False`) and `on_delete=PROTECT`, unless specifically noted. Django names the column `<field>_id` (for example, `category = ForeignKey(Category, ...)` creates the column `category_id` referencing `Category.category_id`).
- Names: `varchar(255)`; UNB IDs and asset identifiers: `varchar(100)`; descriptions: `text`; status/role/choice values: bounded `varchar` sized for the longest choice.
- String normalization:
  - Every entry point (API, Django admin, services, and imports) trims leading and trailing whitespace before saving.
  - Required strings must be nonempty after trimming. A database check constraint rejects empty or untrimmed values as the final guard.
  - Optional strings (`EquipmentType.description`, `Borrower.display_name`, `Borrower.last_name`, `Asset.serial_number`) are trimmed on input and may be empty.
  - Values keep the case they were entered in. Where a column is unique ignoring case, a unique constraint on `Lower(<column>)` enforces it.
  - Category and equipment type names are compared by a name key: lowercase letters and digits only, minus one trailing `s` (`Multi-meters`, `multimeter`, and `Multimeter` all match). The key is stored in `name_key`; the name keeps its spelling.
  - Application validation produces user-facing errors; constraints are the final guard. See [Backend.md](Backend.md#models) for the implementation pattern.
- `NULL` is only allowed where explicitly marked **Yes**.
- `is_deleted` defaults to `False`; soft-deleted records remain in storage and should be excluded from normal active lists and new operations.
- Dates use `date`, not timestamps, as in the supplied model. No automatic expiry for certifications.

## 2. Tables

`PK` = primary key; `FK` = foreign key. All columns are non-nullable unless marked **Yes**. Defaults shown explicitly. "Trimmed, nonempty" means the string normalization rule in section 1, including its check constraint.

### Category

| Column      | Type         | Nullable | Constraints/default                                              |
| ----------- | ------------ | -------- | ---------------------------------------------------------------- |
| category_id | int          | No       | PK                                                               |
| name        | varchar(255) | No       | Trimmed, nonempty; spelling kept as entered                      |
| name_key    | varchar(255) | No       | Generated from `name` (section 1); nonempty; unique, including soft-deleted |
| is_deleted  | boolean      | No       | Default `False`                                                  |

### EquipmentType

| Column      | Type         | Nullable | Constraints/default                                                              |
| ----------- | ------------ | -------- | -------------------------------------------------------------------------------- |
| type_id     | int          | No       | PK                                                                               |
| category_id | int          | No       | FK → Category.category_id (`PROTECT`)                                                     |
| name        | varchar(255) | No       | Trimmed, nonempty; spelling kept as entered                                      |
| name_key    | varchar(255) | No       | Generated from `name` (section 1); nonempty; unique within category, including soft-deleted |
| description | text         | No       | Default empty string `""`; trimmed                                               |
| is_deleted  | boolean      | No       | Default `False`                                                                  |

### Asset

| Column           | Type         | Nullable | Constraints/default                                         |
| ---------------- | ------------ | -------- | ----------------------------------------------------------- |
| asset_id         | int          | No       | PK                                                          |
| type_id          | int          | No       | FK → EquipmentType.type_id (`PROTECT`)                           |
| asset_identifier | varchar(100) | No       | Generated on creation and never changed; trimmed, nonempty; globally unique ignoring case (`SHOP-001` and `shop-001` are the same ID), including soft-deleted |
| name             | varchar(255) | No       | Trimmed, nonempty                                           |
| serial_number    | varchar(100) | No       | Default empty string `""` (optional input); trimmed; not unique |
| acquisition_date | date         | **Yes**  | Optional for imported/older assets                          |
| status           | varchar(20)  | No       | Default `Available`; choices below                          |
| is_deleted       | boolean      | No       | Default `False`                                             |

**Asset statuses:** `Available`, `On_Loan`, `Under_Maintenance`, `Retired`.

**Generated Asset IDs:** every new asset, whether created through the API, Django admin, or an import, gets the next ID from the PostgreSQL sequence `inventory_asset_identifier_seq`, formatted as `EMS-` followed by at least six digits (`EMS-000123`). A number whose ID already exists, ignoring case, is skipped. Users cannot enter or change Asset IDs. IDs created before generation existed keep their values.

Asset ID search trims surrounding whitespace and matches identifiers by case-insensitive substring. A full identifier returns its matching asset. Asset results are paginated at 20 per page. The default list excludes assets whose asset, equipment type, or category is soft-deleted. The Include Archived list also returns archived assets, including those under archived parents, so they can be inspected and restored after their parent is restored; it does not expose active assets under archived parents.

### Borrower

| Column                | Type         | Nullable | Constraints/default                                  |
| --------------------- | ------------ | -------- | ---------------------------------------------------- |
| borrower_id           | int          | No       | PK                                                   |
| display_name          | varchar(255) | No       | Default empty string `""`; trimmed; additive migration 0006 |
| first_name            | varchar(255) | No       | Trimmed; may be empty only for annual-list enrollment |
| last_name             | varchar(255) | No       | Default empty string `""` (optional input); trimmed  |
| unb_id                | varchar(100) | No       | Trimmed, nonempty; unique within Borrower            |
| negligent_damage_flag | boolean      | No       | Default `False`; retained legacy indicator, separate from incident history |
| is_manual_enrollment  | boolean      | No       | Default `True`; `False` when created by annual-list import |
| is_deleted            | boolean      | No       | Default `False`                                      |

`unb_id` is the annual-list matching key. The effective borrower name uses
`display_name` when nonempty, otherwise the combined legacy first and last
names, otherwise the most recently imported username. `display_name` is added
without a backfill, preserving existing names. New manual registrations save
the whole unsplit display name in both `display_name` and the legacy
`first_name` field (with an empty `last_name`) for compatibility; editing the
display name does not rewrite existing first/last values. Older API clients
may continue to provide `first_name` and `last_name`. Import stores each listed
`Username` on the annual-list entry rather than overwriting any borrower name.
An annual-imported borrower can have blank first and last names and display
name; the UI falls back to the imported username. A manually registered
borrower is not authorized unless their UNB ID appears in the current annual
list.

### AnnualBorrowerRoster

| Column                    | Type      | Nullable | Constraints/default |
| ------------------------- | --------- | -------- | ------------------- |
| annual_borrower_roster_id | int       | No       | PK |
| year                      | smallint  | No       | Unique four-digit annual-list identifier |
| imported_at               | timestamp | No       | Server-generated |
| imported_by               | bigint    | No       | FK → `settings.AUTH_USER_MODEL` (`PROTECT`) |
| is_current                | boolean   | No       | Default `True`; at most one current roster |

### AnnualBorrowerRosterEntry

| Column                         | Type         | Nullable | Constraints/default |
| ------------------------------ | ------------ | -------- | ------------------- |
| annual_borrower_roster_entry_id | int          | No       | PK |
| annual_roster_id                | int          | No       | FK → AnnualBorrowerRoster (`PROTECT`) |
| borrower_id                     | int          | No       | FK → Borrower (`PROTECT`); unique per roster |
| username                        | varchar(255) | No       | Trimmed, nonempty; imported username kept separately from borrower names |

### DamageFlag

| Column             | Type         | Nullable | Constraints/default |
| ------------------ | ------------ | -------- | ------------------- |
| damage_flag_id     | int          | No       | PK |
| borrower_id        | int          | No       | FK → Borrower.borrower_id (`PROTECT`) |
| asset_id           | int          | No       | FK → Asset.asset_id (`PROTECT`) |
| incident_date      | date         | No       | Required |
| reason             | varchar(1000)| No       | Trimmed, nonempty |
| notes              | text         | No       | Default empty string `""`; trimmed |
| status             | varchar(12)  | No       | `unresolved` / `resolved`; default `unresolved` |
| reviewed_by        | bigint       | No       | FK → `settings.AUTH_USER_MODEL` (`PROTECT`) |
| reviewed_at        | timestamp    | No       | Server-generated review time |
| created_at         | timestamp    | No       | Server-generated creation time |
| updated_at         | timestamp    | No       | Server-generated update time |
| resolved_by        | bigint       | **Yes**  | FK → `settings.AUTH_USER_MODEL` (`PROTECT`); required when resolved |
| resolved_at        | timestamp    | **Yes**  | Required when resolved |
| resolution_reason  | varchar(1000)| No       | Empty while unresolved; trimmed, nonempty when resolved |

Only a technician-confirmed reviewed negligent incident can be recorded. Damaged returns do not automatically create incidents. Resolution preserves the incident row and requires an authenticated Technician or Administrator and a reason; the resolver is recorded from the authenticated request and cannot be supplied by the client.

### DamageFlagEditAudit

| Column                        | Type        | Nullable | Constraints/default |
| ----------------------------- | ----------- | -------- | ------------------- |
| damage_flag_edit_audit_id     | int         | No       | PK |
| damage_flag_id                | int         | No       | FK → DamageFlag.damage_flag_id (`PROTECT`) |
| edited_by                     | bigint      | No       | FK → `settings.AUTH_USER_MODEL` (`PROTECT`) |
| edited_at                     | timestamp   | No       | Server-generated edit time |
| changed_fields                | json        | No       | Field names changed by the edit |

Each persisted edit creates an audit row in the same transaction as the incident correction. Editor identity and timestamp are server-controlled. A no-op edit does not create an audit row.

### Certification

Implemented in `inventory` migration `0004_certification`.

| Column | Type         | Nullable | Constraints/default                     |
| ------ | ------------ | -------- | --------------------------------------- |
| certification_id | int          | No       | PK                                      |
| name   | varchar(255) | No       | Trimmed, nonempty; unique ignoring case |

### BorrowerCertification

Implemented in `lending` migration `0005_borrower_certification`.

| Column           | Type   | Nullable | Constraints/default                |
| ---------------- | ------ | -------- | ---------------------------------- |
| borrower_id      | int    | No       | FK → Borrower.borrower_id (`PROTECT`)       |
| certification_id | int    | No       | FK → Certification.certification_id (`PROTECT`)  |

**Key:** composite primary key `(borrower_id, certification_id)`.
The schema has no expiry column, so an assignment stays until a technician
removes it. Issue #104's optional expiry date is not implemented.

### TypeCertification

Implemented in `inventory` migration `0005_equipment_type_certifications`.

| Column           | Type   | Nullable | Constraints/default                |
| ---------------- | ------ | -------- | ---------------------------------- |
| type_id          | int    | No       | FK → EquipmentType.type_id (`PROTECT`)  |
| certification_id | int    | No       | FK → Certification.certification_id (`PROTECT`)  |

**Key:** composite primary key `(type_id, certification_id)`. Certification requirements are defined **per equipment type**, not per individual asset.

At checkout, the borrower's `BorrowerCertification` assignments must include
every certification required by the selected asset's equipment type. Missing
assignments block checkout. This check is equipment-specific and separate from
general borrower eligibility. The schema has no certification expiry field, so
checkout does not apply expiry rules.

### Loan

Implemented in `lending.models.Loan` by `0002_loan`, joined with the damage-flag
migration by `0003_merge_20261115_1615`. Loan status is calculated, never
stored; Loan has no `is_deleted`.
The `GET /api/loans/` endpoint retains history even when related records are
soft-deleted. Return-condition choices are also enforced by a database check.

| Column               | Type        | Nullable | Constraints/default                                     |
| -------------------- | ----------- | -------- | ------------------------------------------------------- |
| loan_id              | int         | No       | PK                                                      |
| asset_id             | int         | No       | FK → Asset.asset_id (`PROTECT`)                               |
| borrower_id          | int         | No       | FK → Borrower.borrower_id (`PROTECT`)                            |
| checkout_date        | date        | No       | Required                                                |
| expected_return_date | date        | No       | Required; ≥ checkout_date                               |
| actual_return_date   | date        | **Yes**  | `NULL` while active; if populated, ≥ checkout_date      |
| return_condition     | varchar(20) | **Yes**  | `NULL` while active; `Intact` / `Damaged` when returned |

**Constraints:** One active loan per asset, enforced with a partial unique constraint on `asset_id` where `actual_return_date IS NULL`. Enforce that `actual_return_date` and `return_condition` are either both `NULL` or both populated. Technicians and Administrators may change `expected_return_date` on an active loan via `PATCH /api/loans/<loan_id>/`. The date may be earlier than, equal to, or later than the current expected return date, and must be on or after `checkout_date`. Returned loans cannot be changed. The service locks the Loan row and saves only the expected date atomically, preserving checkout history, return history, and the borrower and asset associations. This requires no schema change.

### MaintenanceRecord

| Column           | Type        | Nullable | Constraints/default                                                         |
| ---------------- | ----------- | -------- | --------------------------------------------------------------------------- |
| maintenance_id   | int         | No       | PK                                                                          |
| asset_id         | int         | No       | FK → Asset.asset_id (`PROTECT`)                                                   |
| technician_id    | bigint      | No       | FK → SystemUser, implemented as `settings.AUTH_USER_MODEL` (`PROTECT`)      |
| maintenance_type | varchar(30) | No       | Choices below                                                               |
| priority         | varchar(10) | No       | Choices below                                                               |
| start_date       | date        | No       | Required                                                                    |
| end_date         | date        | **Yes**  | `NULL` while active; if populated, ≥ start_date                             |

**Maintenance types:** `Inspection`, `Preventative-care`, `Repair`, `Calibration`, `Cleaning`, `Software Service`.
**Priorities:** `Low`, `Medium`, `High`, `Urgent`.

**Constraint:** One active maintenance record per asset; partial unique constraint on `asset_id` where `end_date IS NULL`.

### SystemUser

SystemUser is the logical record for people who sign in to the application. It is implemented on the custom user model `users.User` (`settings.AUTH_USER_MODEL`), whose primary key is `id`. Reference it through `settings.AUTH_USER_MODEL` or `get_user_model()`; do not create a second model for authentication. The required `role` is implemented directly on `users.User` as a `varchar(20)` with the three choices below and a database check constraint (`users_user_role_valid`). Migration `users.0002` assigns `ADMINISTRATOR` to every existing account; it does not change Django staff/superuser flags. New accounts must explicitly select a role; there is no ongoing default. Account access is reversibly deactivated with Django's `is_active` field; technician restoration reactivates the same account. User accounts do not use the application's `is_deleted` soft-delete field.

| Column       | Type         | Nullable | Constraints/default                      |
| ------------ | ------------ | -------- | ---------------------------------------- |
| id           | bigint       | No       | PK                                       |
| username     | varchar(150) | No       | Django `AbstractUser`; unique            |
| first_name   | varchar(150) | No       | Django `AbstractUser`; defaults to empty |
| last_name    | varchar(150) | No       | Django `AbstractUser`; defaults to empty |
| email        | varchar(254) | No       | Django `AbstractUser`; defaults to empty |
| role         | varchar(20)  | No       | `TECHNICIAN`, `FACULTY`, `ADMINISTRATOR` |
| is_active    | boolean      | No       | Django `AbstractUser`; default `True`     |

Other inherited `AbstractUser` authentication and administration fields are omitted. `Borrower.unb_id` identifies borrowers independently of technician account usernames. The approved Technician, Faculty, and Administrator access roles are stored in `users.User.role`. The backend enforces the role policy for each protected operation; a role label alone is never authorization.

### LoginFailureWindow

Short-lived failed-login state for the approved five-attempt/15-minute cooldown policy. The key is an HMAC of the normalized username and client IP so raw identifiers are not stored.

| Column | Type | Nullable | Constraints/default |
| --- | --- | --- | --- |
| key | varchar(64) | No | PK; HMAC bucket key |
| failed_attempts | smallint | No | Default `0` |
| window_started_at | timestamp | No | Start of current 15-minute window |
| locked_until | timestamp | **Yes** | End of the 15-minute sign-in cooldown |
| updated_at | timestamp | No | Automatically updated |

Expired rows are removed by `python manage.py prune_expired_login_windows`; deployments should schedule it daily.

## 3. Relationships

- Category **1 → many** EquipmentType.
- EquipmentType **1 → many** Asset.
- EquipmentType **many ↔ many** Certification through TypeCertification.
- Borrower **many ↔ many** Certification through BorrowerCertification.
- Asset **1 → many** Loan; Borrower **1 → many** Loan.
- Asset **1 → many** MaintenanceRecord; SystemUser **1 → many** MaintenanceRecord (as technician).
- Borrower **1 → many** DamageFlag; Asset **1 → many** DamageFlag.
- SystemUser **1 → many** DamageFlag (as reviewer and resolver) and DamageFlagEditAudit (as editor).
- DamageFlag **1 → many** DamageFlagEditAudit.

## 4. Operating rules

### Checkout and return

1. The agreed checkout policy requires an active, non-soft-deleted borrower with fewer than three unresolved reviewed damage incidents and no overdue open loans; the borrower must have every certification required by the equipment type. The incident-based damage rule is implemented by the borrower detail and damage-flag APIs. POST /api/loans/ enforces annual authorization, borrower overdue and damage standing, and required equipment-type certifications during checkout. Issue #104's optional expiry date is not implemented because the schema has no expiry column.
2. The asset, its equipment type, and its category must not be soft-deleted. An asset must be `Available` to be checked out; `Retired` assets require explicit reactivation first.
3. Checkout creates a Loan and sets Asset.status = `On_Loan` in a single database transaction. Returning it records the return date and condition atomically with the asset status. Intact returns set `Available`. Damaged returns set `Under_Maintenance` and hand off to maintenance-record creation.
4. A borrower who later becomes ineligible may keep and return an existing loan, but may not start new loans.
5. Loan rows are historical records: never remove them through ordinary user-facing deletion actions. Extensions update expected return date, without altering checkout history.

POST accepts only `asset_id`, `borrower_id`, and `expected_return_date`;
`checkout_date` is server-controlled via `timezone.localdate()`. The service locks
Borrower then Asset and creates the loan and updates asset status atomically.
The one-open-loan database constraint remains unchanged. Missing records return
404; business/input violations return 400; success returns 201. No schema change
is required.

### Damage incidents and restrictions

1. Record a damage incident only after a technician has reviewed and confirmed negligent damage. A damaged return alone is not evidence of negligence and never creates a flag automatically.
2. Damage warning level is based only on reviewed incidents with unresolved status: zero is no warning, one is a first warning, two is a final warning, and three or more is damage-ineligible. Resolved incidents remain in history but do not count.
3. Provisional borrower eligibility under currently implemented rules requires current annual-list authorization, no overdue open loans, and fewer than three unresolved reviewed incidents. Missing authorization, overdue loans, or three or more such incidents make the borrower ineligible. An unknown required input makes status unavailable. Checkout enforces the same annual authorization, overdue, and damage restrictions, and separately checks certifications required by the selected equipment type. Provisional `Eligible` does not confirm that a borrower holds the certifications required for particular equipment.
4. `Borrower.negligent_damage_flag` remains a separate legacy indicator. It is not incident history and is not used to calculate counts, warning levels, or eligibility. Existing values are not migrated into incident rows.
5. Editing corrects the existing incident without changing its borrower, identity, review state, or resolution status. The backend records the authenticated editor, server timestamp, and changed field names. Resolving requires a reason and preserves the incident history.

### Maintenance and retirement

1. Starting maintenance requires an asset with no active loan or open maintenance record. The asset must be `Available` for ordinary maintenance or already `Under_Maintenance` with its latest loan completed as `Damaged`. Create the open record and set or retain `Under_Maintenance` in one transaction.
2. Only one maintenance record can be open for an asset; completing it fills `end_date` and makes the asset `Available` unless a separate permitted transition is needed.
3. Retirement makes an asset unavailable for checkout. Direct retirement is allowed only from `Available` when no open loan or maintenance record exists. Completing maintenance can also retire an asset; reactivation sets a `Retired` asset to `Available`. Both operations change only `status` and preserve history. Retirement is distinct from soft deletion.
4. Archive only an `Available` or `Retired` asset with no open loan or maintenance record. Archive changes only `Asset.is_deleted`; it must preserve status, identifiers, certification requirements, and related history. An archived asset cannot be checked out, retired, reactivated, or placed into maintenance.
5. Restore the same asset by clearing `is_deleted`; do not change its status or create a replacement. A Retired asset remains Retired. Do not restore an asset while its equipment type or category is archived. Existing loans, damage records, maintenance records, and certification requirements remain attached to the asset.
6. Use `transaction.atomic()` and row locks (`select_for_update()`) for checkout, return, maintenance, retirement, reactivation, archive, and restore to guard concurrent requests. Also retain database unique constraints.

### Naming, deletion, and restoration

1. Trim whitespace from all string input as described in section 1. Category and equipment type names are unique by name key (section 1); certification names and asset IDs are unique ignoring case. A rejected name reports the existing record's name and whether it is archived. Name and identifier reservations continue across soft deletion.
2. Soft-delete `Category`, `EquipmentType`, `Asset`, and `Borrower`; do not cascade soft-deletion through related tables. Technician account access is instead reversibly deactivated through `users.User.is_active`; it does not use `is_deleted`.
3. Prevent archiving a category with non-archived equipment types, an equipment type with non-archived assets (including Retired assets), or an asset with an open loan or maintenance record. Archive and restore taxonomy records transactionally with row locks. Do not cascade either action; restoring an equipment type requires its category to be active. Deactivated/soft-deleted records are unavailable for new operations, but existing transaction history stays accessible to authorized users.
4. Restore an existing record by clearing `is_deleted`, not by inserting a duplicate. `Certification` and join-table associations are not part of the general soft-delete workflow; changes to them must be deliberate and preserve transaction-related semantics.
5. Use protected physical-deletion behavior on foreign keys. Do not offer ordinary UI deletion of loans or maintenance history; administrative corrections should be controlled and auditable.

### Import, reporting, retention

- Annual borrower authorization is imported through `POST /api/borrowers/annual-import/`.
  Technician and Administrator roles may upload comma-separated `.txt` or `.csv`
  files with the exact header `ID,Username,Year`. IDs match `Borrower.unb_id`;
  usernames are stored on roster entries and borrower names are not overwritten.
  Duplicate IDs in a file, malformed rows, mixed years, invalid years, and listed
  soft-deleted borrowers reject the entire upload with row/file errors. Duplicate
  usernames and names are allowed. A successful same-year upload replaces that
  year's roster; a newer year becomes current and deauthorizes omitted borrowers.
  Older years are rejected. The current authorization remains in effect until a
  successful replacement. Existing borrowers, loans, damage records, and prior
  year roster history are preserved. Same-year replacement updates that year's
  entries, including imported usernames. Successful import responses retain the
  reconciliation summary and include derived borrower lists for newly
  enrolled/newly authorized borrowers, deauthorized borrowers, and deauthorized
  borrowers with open loans; these details are calculated from existing roster
  and loan data and require no additional persistence.
- Borrower-list eligibility is provisional under current rules. A borrower is
  `Eligible` with current annual authorization, no overdue open loans, and fewer
  than three unresolved reviewed damage incidents. Missing current authorization,
  overdue loans, or three or more such incidents result in `Ineligible`;
  `Unavailable` is reserved for a required per-borrower input that is unknown
  when no known restriction already makes the borrower ineligible.
  Assigned certifications are checked against the selected equipment type at
  checkout; this check does not affect general borrower eligibility. No expiry
  rules are inferred, and `Eligible` does not assert that required equipment
  certifications are held. Checkout continues to enforce
  current annual authorization and existing overdue/damage restrictions.
- Inventory spreadsheet imports add only. A row's category is its Category cell, or the sheet name when the sheet has no Category column. Matching categories and types (by name key) are reused; assets already in inventory (same category, type, name, acquisition date and serial number) are counted and skipped; problematic rows are rejected and reported. Existing records are never changed. In Repair or Under maintenance rows open a Repair record for the chosen technician; On loan rows are imported as Available and listed for checkout. Asset IDs in the file are ignored; new assets get generated IDs.
- Preserve lending and maintenance history for availability, utilization, borrowing, and borrower analytics. Derive overdue status from open loans whose expected return date is before today's date.
- Availability analytics counts non-deleted assets by current status, including Retired. Utilization counts loans per asset and measures each loan from checkout through its actual return date, or through `timezone.localdate()` for an open loan. Borrowing and borrower activity filters use the loan's checkout year; completed, active, overdue, and return-condition counts derive from each loan's current return fields. Historical borrower rows remain reportable after borrower soft deletion.
- **Current development policy:** retain records indefinitely; no automatic purging or archival. **Production caveat:** project sponsor must review retention/disposal and personal information handling for RTIPPA compliance before real deployment. Indefinite retention is not itself a compliance determination.
- Use dates (not timestamps) for loan and maintenance fields, consistent with the ER diagram. The requested “busiest lending times” analysis will therefore be limited to date-level patterns (e.g. day/month), not time of day.

## 5. Permissions scope

Three roles are approved: **Technician**, **Faculty**, **Administrator**. Only authorized personnel may access the web application; temporary staff access must be revocable. **Working policy:** Technicians manage inventory, borrowers, loans, certifications, and maintenance; Faculty may view inventory and analytics; Administrators retain their existing permissions on other application areas. Per the client clarification, account self-service and technician-account management are available only to active Technicians, and all Technicians have equal access there. These account-area rules do not change other page permissions. Technicians can create, deactivate, and restore other Technician accounts but cannot deactivate themselves; deactivation sets `users.User.is_active = false`, restoration reactivates the existing account, and both preserve all foreign-key history. Deactivation cannot disable the last active Technician. Deployment creates the first active Technician with the interactive `create_initial_technician` management command; no additional role or database field is introduced. The current implementation stores each role on `users.User.role`; available inventory endpoints allow all roles to read and only Technicians and Administrators to create, change, or delete inventory. Enforce each role's policy server-side.

## 6. Implementation and migrations

- Implement the model fields and constraints above, including check constraints on date ordering and loan return completeness; use Django `TextChoices` for enumerated fields, storing the values exactly as listed above.
- Declare each primary key with the name shown in section 2, for example `category_id = models.AutoField(primary_key=True)`. Join models use `models.CompositePrimaryKey` on their two foreign keys.
- For required strings, add a `CheckConstraint` that rejects empty or untrimmed values. For Category and EquipmentType, add a `UniqueConstraint` on `name_key` (with `category` for `EquipmentType`) and a check that it is nonempty. For other case-insensitive values, add a `UniqueConstraint` on `Lower(<column>)`. Unique constraints on soft-deletable tables have no condition, so deleted rows keep their names reserved.
- PostgreSQL conditional `UniqueConstraint` protects active loan and maintenance records. Database constraints do not replace application validation or transactional state transitions.
- Inspect existing models, migrations, and data before adding constraints; reconcile duplicate names, duplicate IDs, open transactions, and invalid dates before applying them. Never rewrite already-shared migration history casually.
- Migration changes require accompanying updates to this file and tests for uniqueness, invalid states, restoration, and concurrent checkout/maintenance actions.


## Analytics reporting

Analytics is read-only and available to active Technicians, Faculty, and
Administrators using Django session authentication. Inventory owns
`GET /api/analytics/availability-summary/`; lending owns `GET /api/analytics/options/`
and `GET /api/analytics/lending/`. Read-only Excel exports use
`GET /api/analytics/exports/` and reuse these calculations.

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

- Exports support selected reports with the current applied filters, or all
  checkout years/categories/types through the business date. Availability is
  always current. Borrower exports contain frequency totals only, with no borrower
  identities, and preserve the reporting APIs' active-role/session permissions.
  Exports do not write data or change retention rules. No schema change is required.
