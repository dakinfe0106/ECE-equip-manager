# ECE Equipment Management System

The ECE Equipment Management System is a web application for managing equipment that the ECE Shop lends out.

The current process relies heavily on manually maintained Excel files. This project aims to make equipment record keeping, lookup, lending, maintenance tracking, and related workflows easier and more reliable.

## Project Structure

```text
ECE-equip-manager/
├── .github/                   # CI workflow and pull request template
├── frontend/                  # React + TypeScript frontend
├── server/
│   ├── .venv/                 # Local Python environment, not committed
│   └── equipmanager/          # Django project root (where manage.py lives)
│       ├── .env.example
│       ├── requirements.txt       # Packages the app needs to run
│       ├── manage.py
│       ├── pytest.ini
│       ├── ruff.toml
│       ├── equipmanager/      # Project config (settings, root URLs, health check)
│       │   ├── settings.py
│       │   ├── urls.py        # Root URLs; mounts each app's urls.py under /api/
│       │   └── views.py       # Health check
│       ├── inventory/         # App: equipment categories, types, assets
│       ├── lending/           # App: borrowers, annual authorization, loans, returns, lending history
│       ├── maintenance/       # App: maintenance records and workflows
│       ├── users/             # App: users, authentication, roles, permissions
│       └── tests/             # Project-wide tests (health check, auth defaults)
├── docs/
│   ├── README.md              # This guide
│   ├── Architecture.md        # Architecture and the reasons behind it
│   ├── Backend.md             # Backend code conventions and pending decisions
│   ├── database.md            # Database schema and business rules
│   ├── Frontend-Standards.md  # Frontend code conventions
│   ├── UI-Design.md           # Approved UI design, routes, and design tokens
│   ├── Quality.md             # Definition of Done and PO acceptance
│   └── design/prototype/      # Figma Make prototype source (reference only)
├── .gitignore
├── AGENTS.md                  # Workflow rules for developers and coding agents
└── README.md
```

## Django Project vs. Apps

Django splits a backend into one **project** and several **apps**.

- The **project** is the configuration for the whole backend. Here it is the inner `equipmanager/` folder, created once by `django-admin startproject`. It holds settings that apply everywhere: installed apps, database, CORS, authentication, default permissions, and the root `urls.py`. It does not contain business features.
- An **app** is a Python package that owns one area of the business. Each app has its own `models.py`, `views.py`, `urls.py`, `admin.py`, `tests.py`, and `migrations/`, and gets `serializers.py` when it exposes API endpoints. An app is created with `python manage.py startapp <name>` and only becomes active after it is added to `INSTALLED_APPS` in `settings.py`. `startapp` does not create `urls.py`, so a new app also needs one created by hand and included in the root `urls.py`.

Following the modular monolith in [Architecture.md](Architecture.md#7-backend-organization), the apps are `inventory`, `lending`, `maintenance`, and `users`. Put new functionality in the app that owns that business responsibility (for example, equipment checkout goes in `lending`). Do not create a new app for every model or small feature, and do not create a catch-all app such as `core` for features.

`users` defines a custom `User` model (`AUTH_USER_MODEL = 'users.User'`). Always reference users through `settings.AUTH_USER_MODEL` or `get_user_model()`, never `django.contrib.auth.models.User`.

```text
React ──HTTP/JSON──▶ equipmanager/urls.py (project)
                        ├── /api/health/  → equipmanager/views.py
                        ├── /api/         → inventory/urls.py
                        ├── /api/         → lending/urls.py
                        ├── /api/         → maintenance/urls.py
                        └── /api/         → users/urls.py
                                               │
                                               ▼
                                          PostgreSQL
```

Every app's `urls.py` is already included in the root `urls.py`, and each starts as an empty `urlpatterns` list. Add routes to the app's own `urls.py`; the root `urls.py` does not need to change when you add an endpoint.

## Prerequisites

Install the following before starting:

- **Node.js 24**
- **npm**
- **Python 3.14**
- **PostgreSQL 18**

Check versions with:

```bash
node --version
npm --version
python --version
psql --version
```

On macOS, your Python command may be `python3`.

## Clone the Repository

Using SSH:

```bash
git clone git@github.com:schotsuw/ECE-equip-manager.git
```

Or HTTPS:

```bash
git clone https://github.com/schotsuw/ECE-equip-manager.git
```

Then:

```bash
cd ECE-equip-manager
```

---

# Backend Setup

## 1. Create the virtual environment

From the repository root:

### macOS / Linux

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate
cd equipmanager
```

### Windows PowerShell

```powershell
cd server
python -m venv .venv
.\.venv\Scripts\Activate.ps1
cd equipmanager
```

Your prompt should show `(.venv)` when the environment is active.

## 2. Install dependencies

From `server/equipmanager`:

```bash
python -m pip install -r requirements.txt pytest pytest-django ruff
```

This installs the packages in `requirements.txt` plus the test and lint tools (pytest, pytest-django, Ruff). CI installs the same way. The test and lint tools are not in `requirements.txt` because the running application does not need them.

The `.env` file in the next step needs your PostgreSQL password. If PostgreSQL is not installed yet, do [PostgreSQL Setup](#postgresql-setup) first, then come back.

## 3. Create your local environment file

### macOS / Linux

```bash
cp .env.example .env
```

### Windows PowerShell

```powershell
copy .env.example .env
```

The `.env` file contains local values such as:

```text
DJANGO_SECRET_KEY=
DJANGO_DEBUG=True

DB_NAME=equipmanager
DB_USER=postgres
DB_PASSWORD=
DB_HOST=localhost
DB_PORT=5432

CORS_ALLOWED_ORIGINS=http://localhost:5173

FRONTEND_BASE_URL=http://localhost:5173
EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
EMAIL_HOST=<your SMTP host>
EMAIL_PORT=587
EMAIL_HOST_USER=<your SMTP username>
EMAIL_HOST_PASSWORD=<your SMTP password>
EMAIL_USE_TLS=True
DEFAULT_FROM_EMAIL=<your verified sender>
```

`.env` is ignored by Git.

`.env.example` is committed and should contain required variable names, but not real secrets.
Forgot-password email delivery needs your own SMTP provider values in the ignored `.env`; never commit them. The application does not print reset links to the console. Reset links expire after one hour. During deployment, run `python manage.py create_initial_technician` interactively once to provision the first active Technician account; do not pass credentials as command-line arguments. The command refuses to run if any Technician account already exists. Create and manage subsequent accounts through the Technician Accounts page; recover an inactive account through the controlled deployment administration process. Schedule `python manage.py prune_expired_login_windows` daily to clean up failed-login tracking rows.

## 4. Generate a Django secret key

From `server/equipmanager`:

```bash
python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"
```

Copy the generated value into:

```text
DJANGO_SECRET_KEY=
```

inside your `.env`.

---

# PostgreSQL Setup

Each developer uses a local PostgreSQL 18 database for day-to-day development.

The shared/staging database is separate and should not normally be used for local feature development.

## 1. Install PostgreSQL 18

Download PostgreSQL 18 from the [EDB installer](https://www.enterprisedb.com/downloads/postgres-postgresql-downloads) for macOS or Windows. Keep the default port (`5432`) and the `postgres` superuser, and remember the password you choose. The installer includes pgAdmin 4 and `psql`.

Only run one PostgreSQL server on your computer. If you already run PostgreSQL 18 from Postgres.app, Homebrew, or another EDB installation, keep that server and do not install or start a second one. The project and CI use PostgreSQL 18; other major versions are not supported.

Add the PostgreSQL command-line tools to your PATH if `psql` is not found:

### macOS

```bash
echo 'export PATH="/Library/PostgreSQL/18/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

### Windows

Add `C:\Program Files\PostgreSQL\18\bin` to the system or user `Path`, then open a new terminal.

Confirm the installation:

```bash
psql --version
```

The PostgreSQL service normally starts when the computer boots. If it is not running, see [Troubleshooting](#troubleshooting).

## 2. Create the local database

Using `psql`:

```bash
psql -U postgres -h localhost -c "CREATE DATABASE equipmanager;"
```

Use the PostgreSQL password configured on your own machine.

Put that password in your local `.env`:

```text
DB_PASSWORD=<your local PostgreSQL password>
```

Developers do not need to share the same local PostgreSQL password.

The `.env.example` template uses `postgres` as its sample `DB_PASSWORD`. After copying it, update `DB_PASSWORD` in your local `.env` to the password you configured for your local PostgreSQL `postgres` user. Never commit the local `.env` file.

You can also create the database using pgAdmin 4: open **Servers → PostgreSQL 18 → Databases**, right-click **Databases**, select **Create → Database**, and name it `equipmanager`.

---

# Database Migrations

Migrations keep the database structure up to date with the Django models.

If you change a Django model:

```bash
python manage.py makemigrations
python manage.py migrate
```

Commit the generated migration with the feature that introduced the model change.

If you pull code that already contains new migration files:

```bash
python manage.py migrate
```

You do not need to run `makemigrations` again unless you changed a model yourself.

Before opening a pull request that changes models:

```bash
python manage.py makemigrations --check --dry-run
```

Once a migration has been merged into `main`, do not casually delete or rewrite it.

Apply committed migrations to your local database after pulling changes. The deployment owner applies them to the shared database during deployment; merging into `main` does not apply migrations automatically.

---

# Run the Backend

From `server/equipmanager` with the virtual environment active:

```bash
python manage.py migrate
python manage.py runserver
```

The Django development server runs at:

```text
http://127.0.0.1:8000
```

## Optional: Django Admin

Create a local admin account:

```bash
python manage.py createsuperuser
```

Then visit:

```text
http://127.0.0.1:8000/admin
```

Each developer creates their own local admin user because it is stored in their own local database.

## First-run checklist

From `server/equipmanager` with the virtual environment active, all four of these should pass before you start a feature. They are the same checks CI runs.

```bash
python -m ruff check .                              # All checks passed!
python manage.py check                              # System check identified no issues
python manage.py makemigrations --check --dry-run   # No changes detected
python -m pytest                                    # all tests pass
```

Then follow [Verify the Frontend Is Connected to the Backend](#verify-the-frontend-is-connected-to-the-backend).

---

# Frontend Setup

From the repository root, install the exact frontend dependencies recorded in the lockfile:

```bash
cd frontend
npm ci
```

This installs the frontend tools, including ESLint and Vitest. It requires access to the npm registry. If installation cannot reach the registry, check the configured registry with `npm config get registry` (normally `https://registry.npmjs.org/`) and test connectivity with `npm ping`, then retry `npm ci`.

Use `npm install` when you intentionally add or update dependencies; review and commit the resulting changes to both `package.json` and `package-lock.json`.

Start the Vite development server:

```bash
npm run dev
```

By default, Vite normally serves the frontend at:

```text
http://localhost:5173
```

The configured frontend stack includes:

- React
- TypeScript
- Vite
- Tailwind CSS
- React Router
- ESLint
- Vitest

Vitest is configured as the frontend test runner. Tailwind CSS is configured in `vite.config.ts` and imported in `src/index.css`; existing global CSS is in its base layer. React Router uses `BrowserRouter` with routes defined in `src/AppRoutes.tsx`. `/login`, `/forgot-password`, and `/reset-password` are public; only active Technicians can sign in to the EMS. `/` shows the live dashboard; `/assets` provides inventory management and category/type archive and restore through Manage Categories & Types; `/borrowers` provides borrower management and annual authorization reconciliation; `/loans` provides loan history, checkout, returns, extensions, search, filters, and borrower/asset-specific history; `/maintenance` provides maintenance workflows and exact asset history; `/analytics` shows analytics reports; and `/import-export` provides annual borrower-list and equipment spreadsheet imports plus inventory/lending exports. `/users` provides active-Technician account management, including creation, permitted edits to other technicians, deactivation, and restoration; `/settings` provides profile and password self-service for the signed-in Technician. Username and role remain read-only in account edits. Faculty and Administrator application roles cannot access EMS pages or protected APIs. Django deployment administration is separate and requires Django staff/superuser privileges. Asset creation is available behind the login check. Unknown paths show a fallback. Interactive authentication tests use jsdom and Testing Library; API tests use MSW.

After pulling tooling changes, run `npm ci` from `frontend/`. No separate Tailwind or Router setup is needed per developer. Use Tailwind classes for component styling and React Router links for internal navigation. When deploying the frontend, configure the host to serve `index.html` for client-side routes while keeping `/api/` requests routed to Django.

For local API configuration, copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_URL` (default `http://localhost:8000/api`). Restart Vite after changing it. Variables prefixed with `VITE_` are exposed to the browser; never put secrets in them. On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`.

The browser frontend calls Django from a different origin. Django provides CORS response headers for origins listed in `CORS_ALLOWED_ORIGINS` in `server/equipmanager/.env` (comma-separated, default `http://localhost:5173`), allowing the browser to read API responses. `CSRF_TRUSTED_ORIGINS` lists origins trusted for session-authenticated writes; it defaults to `CORS_ALLOWED_ORIGINS` when omitted. CORS is not authentication and does not prevent non-browser clients from calling the API. If the frontend runs on a different port or host, add that origin explicitly to both settings; do not enable all origins.

---

# Running the Full Application

Use two terminals.

## Terminal 1: Backend

```bash
cd server
```

Activate the virtual environment.

### macOS / Linux

```bash
source .venv/bin/activate
cd equipmanager
python manage.py runserver
```

### Windows PowerShell

```powershell
.\.venv\Scripts\Activate.ps1
cd equipmanager
python manage.py runserver
```

## Terminal 2: Frontend

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173/login`. Sign in with an existing Django account. To create a local account, run `python manage.py createsuperuser` from `server/equipmanager/` with the backend virtual environment active. No demo credentials are included. Successful login opens the requested application page or `/assets`; refreshing preserves the session. Use **Sign out** in the sidebar to end it.

For frontend-only verification, `npm test -- --run` includes mocked login/session tests. These do not replace testing the running React and Django applications together. The first active Technician is provisioned with the management command documented in [Backend.md](Backend.md#authentication-and-authorization). Subsequent Technician accounts are managed in the EMS; Django admin is reserved for deployment administration. Registration, SSO, and application-role management screens are not available in the EMS.

## Verify the Frontend Is Connected to the Backend

The frontend and backend run on different origins (`localhost:5173` and `localhost:8000`). Three things must work for them to talk:

1. Django is running and serving `/api/`.
2. Django's CORS settings allow the frontend's origin, so the browser accepts the response.
3. The frontend calls the right URL (`VITE_API_URL`, defaulting to `http://localhost:8000/api`).

Check them in this order:

**1. The backend answers on its own.** With `runserver` running:

```bash
curl -i http://localhost:8000/api/health/
```

Expect `HTTP/1.1 200 OK` and `{"status": "ok"}`. If this fails, the problem is the backend, not the frontend.

**2. CORS allows the frontend origin.** Pretend to be the browser by sending an `Origin` header:

```bash
curl -i -H "Origin: http://localhost:5173" http://localhost:8000/api/health/
```

The response must include the header `Access-Control-Allow-Origin: http://localhost:5173`. If that header is missing, add the origin to `CORS_ALLOWED_ORIGINS` in `server/equipmanager/.env` and restart `runserver`.

**3. The browser gets the response.** Open `http://localhost:5173/login` and the browser developer tools (**Network** tab). An anonymous `auth/me/` response of `403` is expected. Sign in and check that `auth/csrf/` succeeds, `auth/login/` returns `200`, and the assets request succeeds. A `blocked by CORS policy` message in the **Console** tab means step 2 is failing. Use the same host for both servers (`localhost` rather than mixing it with `127.0.0.1`).

**4. Automated checks.** `server/equipmanager/tests/test_health.py` verifies the response and CORS header through Django's test client. It runs with `python -m pytest` and in CI. The frontend's MSW tests exercise the API client with mocked HTTP responses; they do not verify connectivity to a running backend.

Protected DRF endpoints require a logged-in active Technician session (see [Authentication](Architecture.md#9-authentication-and-authorization)) and return `403` for unauthenticated or non-Technician requests with the current configuration. The inventory app provides category and equipment-type lookups and asset list, create, and update routes. The lending app provides borrower list/create/detail/update and damage-flag endpoints, plus loan history, checkout, returns, and extensions. Maintenance provides record list/create/detail/update/completion and technician lookup endpoints. `/api/health/` is public and is the endpoint to use for connection checks.

---

# API

The React frontend calls the Django API at:

```text
http://localhost:8000/api/
```

All endpoints live under `/api/` and end with a trailing slash.

Only active Technicians can access protected EMS endpoints. This global access boundary takes precedence over any narrower per-operation role wording in the endpoint descriptions below. Public authentication, password-reset, and health endpoints are explicitly identified.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health/` | Public. Checks that the API is reachable: `{"status": "ok"}` |
| GET | `/api/dashboard/` | Authenticated application roles. Returns current counts of non-archived, non-retired inventory. |
| GET | `/api/analytics/options/` | Authenticated application roles. Returns category/type filter options and available checkout years. |
| GET | `/api/analytics/availability-summary/` | Authenticated application roles. Current asset status counts by equipment type; supports category/type filters. |
| GET | `/api/analytics/lending/` | Authenticated application roles. Loan-day, monthly borrowing, or borrower-frequency report selected with `report`; supports checkout year and category/type filters. |
| GET | `/api/analytics/exports/` | Authenticated application roles. Downloads selected `reports` as one Excel workbook, with current-filter or all-data scope; see [Excel export](Backend.md#excel-export). |
| GET | `/api/loans/` | Technician or Administrator. Read-only loan history with status, expected-return-date, asset-status, and search filters; see the [loans contract](Backend.md#issue-110-read-only-loans-contract). |
| GET | `/api/auth/csrf/` | Public. Sets the CSRF cookie and returns `{csrfToken}`. |
| POST | `/api/auth/login/` | Public, CSRF-protected. Accepts `{username, password}`; returns the current user or `400` for invalid credentials. |
| GET | `/api/auth/me/` | Returns `id`, `username`, `first_name`, `last_name`, `email`, `role`, and `role_label`; returns `403` when signed out. |
| POST | `/api/auth/logout/` | Public, CSRF-protected. Ends the session; returns `204` even when already signed out. |
| GET, PATCH | `/api/auth/profile/` | Active Technician only. Reads or updates the signed-in user's first name, last name, and email; username and role are read-only. |
| POST | `/api/auth/password/change/` | Active Technician only, CSRF-protected; requires current and new password plus confirmation. |
| POST | `/api/auth/password/reset/` | Public, CSRF-protected. Returns the same `202` message for every valid email address; emails a one-time link to a matching active Technician. |
| POST | `/api/auth/password/reset/confirm/` | Public, CSRF-protected. Sets a password from a valid one-hour reset link; invalid links get a generic error. |
| GET | `/api/categories/` | Authenticated. Lists active equipment categories for the asset form. |
| POST | `/api/categories/` | Technician or Administrator. Creates a category from `{name}`. The name is trimmed and must not match an existing category's name key ([database.md](database.md#1-conventions)), including archived categories; a match returns `400` naming the existing category. |
| GET | `/api/categories/summary/` | Authenticated. Lists categories for the retained category-management components (no demo page route), ordered by `category_id`, with `is_deleted` and `equipment_type_count`. Supports `search` (name contains) and `deleted` (`false` by default, `true`, or `all`). |
| GET | `/api/categories/<id>/equipment-types/` | Authenticated. Lists a category's active equipment types, ordered by `type_id`, for the retained category detail popup (no demo page route). Returns `404` for an unknown category. |
| GET | `/api/certifications/` | Authenticated. Lists certification IDs and names ordered by name. |
| POST | `/api/certifications/` | Technician or Administrator. Creates a trimmed, nonempty certification from `{name}`; names are unique ignoring case and duplicates return `400`. |
| GET | `/api/equipment-types/` | Authenticated. Lists equipment types whose category is active, ordered by `type_id`, including each type's `required_certifications`. Supports `category_id` and `deleted` (`false` by default, `true`, or `all`). |
| POST | `/api/equipment-types/` | Technician or Administrator. Creates an equipment type from `{name, category_id}` (optional `description`) in an active category. The name must not match the name key of another type in its category, including archived types; a match returns `400` naming the existing type. |
| GET | `/api/equipment-types/<id>/certifications/` | Authenticated. Returns the equipment type and its `required_certifications`. |
| PUT | `/api/equipment-types/<id>/certifications/` | Technician or Administrator. Replaces required certifications with `{certification_ids: [...]}`; an empty list clears requirements. |
| GET | `/api/assets/` | Authenticated, paginated active assets by default; supports case-insensitive `search` across Asset ID and name, `category_id`, `equipment_type_id`, and stored-value `status` filters, plus `deleted=all` for Include Archived or `deleted=true` for archived-only results. Archived assets remain inspectable even when their type/category is archived; active assets under archived parents remain hidden. `/api/assets/lookup/` is an alias. The older `asset_identifier` parameter still works but matches the Asset ID only. |
| GET | `/api/analytics/availability/` | Authenticated. Groups active assets by equipment type with counts for Available, On Loan, Under Maintenance, and Retired. Supports `category_id` and `equipment_type_id`; add `export=xlsx` to download the same filtered report as an Excel workbook. |
| GET | `/api/analytics/years/` | Authenticated. Returns checkout years present in lending records plus the current configured year. |
| GET | `/api/analytics/utilization/` | Authenticated. Reports per-asset loan count, total loan days, and average loan days, sorted by loan frequency. Supports `year`, `category_id`, and `equipment_type_id`; add `export=xlsx` for a filtered workbook. |
| GET | `/api/analytics/borrowing/` | Authenticated. Returns total, completed, active, overdue, intact-return, and damaged-return loan counts. Supports `year`, `category_id`, and `equipment_type_id`; add `export=xlsx` for a filtered workbook. |
| GET | `/api/analytics/borrowers/` | Authenticated. Returns borrower ID, UNB ID, name, and total/completed/active/overdue/damaged-return counts. Supports `search` across borrower ID, UNB ID, and name plus `year`, `category_id`, and `equipment_type_id`; add `export=xlsx` for a filtered workbook. Borrower history is included even when the borrower is soft-deleted. |
| GET | `/api/borrowers/` | Authenticated Technician/Administrator only. Lists active borrowers, paginated at 20 per page; supports trimmed, case-insensitive `search` across UNB ID, effective display name, legacy first/last names, and imported username, plus combined `eligibility_status`, `standing`, and `active_loans` filters applied before pagination. Returns effective `display_name`, imported `username`, `active_loans_count` (open loans only), provisional `eligibility_status` (`eligible`, `ineligible`, or `unavailable`), and `standing`. Eligibility is provisional: Eligible means current annual authorization, no overdue open loans, and fewer than three unresolved reviewed damage incidents; certification verification is not included. |
| POST | `/api/borrowers/annual-import/` | Technician or Administrator. Accepts comma-separated `.txt` or `.csv` with exact headers `ID,Username,Year`; Year must be a four-digit value from 1000 through 9999. Matches by UNB ID, replaces the current annual list only after successful validation, stores usernames separately, and reports file/row errors without applying invalid uploads. Success preserves the summary fields and adds detailed newly enrolled/newly authorized borrowers (`unb_id`, effective `display_name`, `record_created`), deauthorized borrowers (`unb_id`, effective `display_name`), and deauthorized borrowers with open loans (`unb_id`, effective `display_name`, `active_loans_count`). Open-loan counts include overdue loans and exclude returned loans. Annual authorization remains current until a newer or same-year list is successfully processed. Assigned certifications are checked separately at checkout against the selected equipment type; no expiry rule is implemented. |
| POST | `/api/borrowers/` | Technician or Administrator. Manually registers a borrower from `{unb_id, display_name}` (optional `certification_ids`) and sets `is_manual_enrollment: true`; legacy `{unb_id, first_name, last_name}` payloads remain supported. The complete display name is saved unsplit to legacy `first_name` with an empty `last_name` for compatibility. Rejects blank required fields or duplicate `unb_id` values (including soft-deleted rows) with `400`. |
| GET | `/api/borrowers/<borrower_id>/` | Technician or Administrator. Returns borrower identity, imported username when available, `is_manual_enrollment`, the separate `negligent_damage_flag` legacy indicator, provisional `eligibility_status`, `standing`, open `active_loans_count`, `unresolved_damage_flag_count`, `damage_warning_level` (`no_warning`, `first_warning`, `final_warning`, or `ineligible`), `damage_eligible`, and `certifications` (`{certification_id, name}` records). It does not return individual active or overdue loan details; certification verification is not included in eligibility. |
| PATCH | `/api/borrowers/<borrower_id>/` | Technician or Administrator. Updates `display_name` without changing existing legacy first/last values; legacy `first_name`/`last_name` payloads remain supported. An optional `certification_ids` list replaces the borrower's certifications (an empty list removes them all, and omitting it changes nothing; duplicate or unknown IDs return `400`). Returns the updated borrower detail representation. |
| GET | `/api/borrowers/<borrower_id>/damage-flags/` | Technician or Administrator. Returns all unresolved and resolved incident history plus the backend-calculated damage summary. |
| POST | `/api/borrowers/<borrower_id>/damage-flags/` | Technician or Administrator. Records an explicitly reviewed negligent incident; accepts `equipment_id`, `incident_date`, `reason`, optional `notes`, and `reviewed: true`. Reviewer identity/time are server-controlled. |
| PATCH | `/api/borrowers/<borrower_id>/damage-flags/<damage_flag_id>/` | Technician or Administrator. Corrects incident equipment, date, reason, or notes in place and records editor/time/changed fields in audit history. |
| POST | `/api/borrowers/<borrower_id>/damage-flags/<damage_flag_id>/` | Technician or Administrator. Resolves an unresolved incident with a required `resolution_reason`; retains the incident in history. |
| GET | `/api/loans/` | Technician or Administrator. Read-only loan history ordered by loan ID; supports `borrower_unb_id` for exact borrower-specific history (including active, overdue, and returned loans), status, expected-return date bounds, current asset status, and general search across borrower/asset details. The borrower filter combines with other filters and can be cleared in the Lending UI without changing them. |
| GET | `/api/loans/export/` | Technician or Administrator. Downloads all loans with borrower details and Active/Overdue/Completed status as an Excel workbook; see [Record exports](Backend.md#record-exports). |
| POST | `/api/loans/` | Technician or Administrator. Checks out an available asset to a borrower authorized by the current annual list and meeting existing overdue/damage restrictions; also rejects missing certifications required by the selected asset's equipment type. Accepts `{asset_id, borrower_id, expected_return_date}` and sets `Asset.status` to `On_Loan` transactionally. Certification assignments are checked for presence only; no expiry rule is implemented. |
| POST | `/api/assets/` | Technician or Administrator. Creates an asset from `{name, equipment_type_id}` (optional `serial_number` and `acquisition_date`) with an active equipment type in an active category. The Asset ID is generated (`EMS-000123`); sending `asset_identifier` returns `400`. Status starts as `Available`. |
| POST | `/api/assets/import/validate/` | Technician or Administrator. Previews an equipment spreadsheet (`.xlsx`) import without saving; multipart `file` and optional `repair_technician_id`. See [Record imports](Backend.md#record-imports). |
| POST | `/api/assets/import/` | Technician or Administrator. Runs the equipment spreadsheet import and returns `201` with the same summary; adds new assets only. See [Record imports](Backend.md#record-imports). |
| GET | `/api/assets/export/` | Technician or Administrator. Downloads active inventory, including Retired assets, as an Excel workbook; see [Record exports](Backend.md#record-exports). |
| GET | `/api/assets/<asset_id>/` | Authenticated. Returns one asset. |
| PATCH | `/api/assets/<asset_id>/` | Authenticated asset edit; accepts `name`, `serial_number`, and `acquisition_date` only. |
| POST | `/api/assets/<asset_id>/retire/` | Technician or Administrator. Retires an Available asset only when it has no open loan or maintenance record. |
| POST | `/api/assets/<asset_id>/reactivate/` | Technician or Administrator. Reactivates a Retired asset to Available. |
| POST | `/api/assets/<asset_id>/archive/` | Technician or Administrator. Soft-deletes an Available or Retired asset only when it has no open loan or maintenance record; preserves the existing status, IDs, certification requirements, and history. |
| POST | `/api/assets/<asset_id>/restore/` | Technician or Administrator. Restores the same asset when its equipment type and category are active; clears only `is_deleted`, preserving its previous operational status and history. |
| GET | `/api/maintenance-records/` | Technician or Administrator. Lists maintenance history; supports `status` (`all`, `in_progress`, `completed`), `maintenance_type`, `priority`, `asset_identifier`, and `asset_id` filters. |
| POST | `/api/maintenance-records/` | Technician or Administrator. Creates an open maintenance record and sets the eligible asset to `Under_Maintenance` transactionally. |
| GET | `/api/maintenance-records/<id>/` | Technician or Administrator. Returns a maintenance record, including completed history. |
| PATCH | `/api/maintenance-records/<id>/` | Technician or Administrator. Updates an active record's maintenance type, priority, or assigned active technician. |
| POST | `/api/maintenance-records/<id>/complete/` | Technician or Administrator. Completes an active record with an optional end date and Available or Retired asset outcome. |
| GET | `/api/maintenance-records/technicians/` | Technician or Administrator. Lists active Technician accounts for assignment. |
| GET | `/api/technicians/` | Active Technician only. Lists Technician accounts, including inactive accounts. |
| POST | `/api/technicians/` | Active Technician only. Creates a Technician account with validated EMS credentials. |
| POST | `/api/technicians/<user_id>/deactivate/` | Active Technician only. Deactivates an account while preserving history; prevents deactivation of the last active Technician. |
| POST | `/api/technicians/<user_id>/restore/` | Active Technician only. Restores an inactive Technician account without changing its credentials or history. |

The general asset edit endpoint keeps `asset_identifier`, `equipment_type`, and `status` read-only. Status transitions must use their corresponding loan, maintenance, retirement, or reactivation workflow so related records and state changes remain consistent. Archive and restore are separate soft-deletion workflows; they do not alter status or delete history.

The asset creation form gets category and equipment-type choices from the API. For a local demo, populate the catalog with `python manage.py seed_fake_assets` after applying migrations. This creates synthetic demo records; it is not production inventory data.

By default, API endpoints require an authenticated Django session (`IsAuthenticated` in `REST_FRAMEWORK` settings). A view that must be public has to opt out explicitly.

## Adding an Endpoint

New endpoints go in the app that owns the feature, not in the project folder. Follow [Backend.md](Backend.md) for models, services, serializers, soft deletion, permissions, and the tests each endpoint needs. Before adding or changing a model, read [database.md](database.md); schema changes must match it, and any approved schema change updates it in the same pull request. For example, to add `/api/equipment/` to `inventory`:

1. Add the model to `inventory/models.py`, then run `python manage.py makemigrations inventory` and `python manage.py migrate`.
2. Create `inventory/serializers.py` with a serializer for the model.
3. Add the view to `inventory/views.py`.
4. Add the route to `inventory/urls.py`, for example `path('equipment/', views.EquipmentList.as_view(), name='equipment-list')`. It is already mounted under `/api/`.
5. Add tests in `inventory/tests.py`.

Resource names use plural nouns and a trailing slash (see [API Conventions](Architecture.md#8-api-conventions)).

## Trying a Protected Endpoint

Once a protected endpoint exists, opening it without a logged-in session returns `403`. To try it in the browser:

1. Create a local admin account once with `python manage.py createsuperuser`.
2. Log in at `http://localhost:5173/login` with that account.
3. In the same browser, sign in as an active Technician and open an implemented endpoint, for example `http://localhost:8000/api/assets/`. Django REST Framework shows an interactive page where you can read data and send permitted requests. Django admin remains available at `http://localhost:8000/admin/` for deployment administration by Django staff/superusers.

Use the same host for both steps. Cookies for `localhost` and `127.0.0.1` are separate, so logging in on one does not log you in on the other.

In tests, log in with DRF's `APIClient` instead:

```python
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient


@pytest.mark.django_db
def test_equipment_list_requires_login():
    client = APIClient()
    assert client.get('/api/equipment/').status_code == 403

    user = get_user_model().objects.create_user(
        username='tech', password='pw-for-tests', role='TECHNICIAN'
    )
    client.force_login(user)
    assert client.get('/api/equipment/').status_code == 200
```

All four apps share the `/api/` prefix, so a path must be unique across every app, not just within its own `urls.py`. If two apps define the same path (for example, both define `users/`), Django uses whichever app is included first in `equipmanager/urls.py` and silently ignores the other. Name each path after a resource the app owns: `equipment/` in `inventory`, `loans/` in `lending`.

---

# Testing

## Frontend

From `frontend`, run the available checks:

```bash
npm run lint
npm run build
npm test -- --run
```

Vitest runs the frontend tests. The test command fails if no tests are discovered, so missing tests or broken discovery cannot silently pass CI.

## Backend

From `server/equipmanager` with the virtual environment active:

```bash
python -m pytest
python -m ruff check .
```

pytest, pytest-django, and Ruff are installed in Backend Setup, step 2.

pytest collects each app's `tests.py` and any `test_*.py` file (see `pytest.ini`). Ruff skips generated `migrations/` folders (see `ruff.toml`).

---

# Linting

## Frontend

```bash
cd frontend
npm run lint
```

## Backend

```bash
cd server/equipmanager
python -m ruff check .
```

Ruff is installed in Backend Setup, step 2.

---

# Adding Python Packages

Activate the backend virtual environment first.

Install the package:

```bash
python -m pip install <package>
```

Find the installed version:

```bash
python -m pip show <package>
```

Then add one pinned line to `requirements.txt` by hand, for example `django-filter==25.2`. Only add packages the running application needs. Development tools (pytest, pytest-django, Ruff) are installed by name in Backend Setup and in CI instead.

Do not use `pip freeze > requirements.txt`. It writes every package in your virtual environment, including pytest and Ruff and anything you installed to experiment, into the production requirements.

Mention new packages in your pull request, since teammates need to run `python -m pip install -r requirements.txt` after pulling.

---

# Git and Pull Request Workflow

Do not work directly on `main`.

Start from the latest `main`:

```bash
git switch main
git pull origin main
git switch -c feature/<description>
```

After completing branch work and before pushing, fetch and merge the latest `main` while on the feature branch:

```bash
git fetch origin
git merge origin/main
```

If conflicts occur, the agent explains the competing changes and proposes a resolution. Obtain explicit user approval before editing conflicted files or completing the resolution. Rerun affected checks after integration and review the diff before pushing. Use brief, clear commit messages, such as `Add equipment search`.

After pulling or merging `main`, from `server/equipmanager` with the virtual environment active:

```bash
python -m pip install -r requirements.txt   # pick up new packages
python manage.py migrate                    # apply new migrations
```

Also compare `.env.example` with your `.env` and copy over any new settings.

Before every push, run the checks CI runs. From `frontend/`:

```bash
npm run lint
npm test -- --run
npm run build
```

From `server/equipmanager/` with the virtual environment active:

```bash
python -m ruff check .
python manage.py check
python manage.py makemigrations --check --dry-run
python -m pytest
```

Push when authorized by the user or approved workflow:

```bash
git push -u origin feature/<description>
```

The user creates the pull request in GitHub, targeting `main`. The agent provides a suggested title, a concise change summary, validation results, and any remaining actions; it does not create the PR automatically.

CI runs automatically and checks the frontend and backend.

Do not merge until required CI checks pass and the required review is complete.

## Feature completion and acceptance

Follow [Quality.md](Quality.md) for the Definition of Done and product acceptance process, and [AGENTS.md](../AGENTS.md) for the plan-and-approval workflow. Use the [PR template](../.github/pull_request_template.md) to document changes and validation.

Frontend, backend, database, and testing tasks may be split under a parent feature. The responsible feature developer coordinates dependencies and integration. A finished sub-task or merged PR does not make the parent feature Done: all required work must be integrated, acceptance testing must pass, and the Product Owner must accept the result before the GitHub issue moves to Done.

Use the Microsoft Teams group to communicate about pull requests and overlapping work, especially when multiple developers may be changing the same files or feature. Changes to shared files (`equipmanager/settings.py`, `equipmanager/urls.py`, `requirements.txt`, `.env.example` files, `.github/workflows/ci.yml`, and the documents in `docs/`) are worth a message before you start.

For the reasons behind the Git workflow and other architecture decisions, see [Architecture.md](Architecture.md#4-git-and-collaboration-workflow).

---

# Troubleshooting

**`Port 5432 is already in use`**

Another PostgreSQL server is running. Find it with `sudo lsof -i :5432` on macOS or `netstat -ano | findstr :5432` on Windows. Keep one server and stop or uninstall the duplicate installation.

**`password authentication failed for user "postgres"`**

Make sure `DB_PASSWORD` in `server/equipmanager/.env` matches the password for your local PostgreSQL `postgres` user.

**`database "equipmanager" does not exist`**

Create it by following [PostgreSQL Setup](#postgresql-setup), step 2.

**`KeyError: 'DJANGO_SECRET_KEY'` or `The SECRET_KEY setting must not be empty`**

Check that `server/equipmanager/.env` exists and that `DJANGO_SECRET_KEY` contains the generated key from Backend Setup.

**`psql: command not found`**

Add PostgreSQL's `bin` directory to PATH as described in PostgreSQL Setup, then open a new terminal. On macOS, run `source ~/.zshrc` after updating it.

**`connection refused` or `could not connect to server`**

Check the server with `pg_isready -h localhost`. On Windows, open Services and start `postgresql-x64-18` (or the installed version). For an EDB installation on macOS, start the service with `sudo launchctl load /Library/LaunchDaemons/postgresql-18.plist` (or the matching version).

**`ModuleNotFoundError: No module named 'django'`**

The virtual environment is not active. Activate it (`source server/.venv/bin/activate` on macOS/Linux, `.\server\.venv\Scripts\Activate.ps1` on Windows) and install dependencies as described in Backend Setup.

**Frontend shows `blocked by CORS policy` in the browser console**

The frontend's origin is not in `CORS_ALLOWED_ORIGINS` in `server/equipmanager/.env`. Add it (for example `http://localhost:5173`) and restart `runserver`.

**Asset edits return `403` even though the asset list loads**

Check that the frontend origin (including its scheme, host, and port) is listed in `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` in `server/equipmanager/.env`, then restart `runserver`. When the CSRF setting is omitted, it defaults to the CORS origins. Confirm the request includes the current `csrftoken` cookie and `X-CSRFToken` header.

**Login fails or the session does not persist**

Use an existing active Django account. Unknown users, wrong passwords, and inactive accounts intentionally show the same error. Confirm both servers use `localhost`, requests include cookies, and the frontend origin is allowed by CORS and CSRF settings. Login obtains a CSRF token before submission and refreshes it after success. A server/connection failure during the initial session check offers **Try again**; an expired session returns to login. Do not disable CSRF or enable all origins to bypass a failure.

**`relation "..." does not exist`**

The database is missing tables. Run `python manage.py migrate`.

**`InconsistentMigrationHistory: Migration admin.0001_initial is applied before its dependency users.0001_initial`**

Your local database was migrated before the custom `users.User` model existed. Django cannot switch user models on an existing database, so recreate your local database once. This deletes all local data, including your local superuser. Stop `runserver` first:

```bash
psql -U postgres -h localhost -c "DROP DATABASE equipmanager WITH (FORCE);"
psql -U postgres -h localhost -c "CREATE DATABASE equipmanager;"
python manage.py migrate
python manage.py createsuperuser
```

**`database "equipmanager" is being accessed by other users`**

Something still has a connection open, usually `runserver` in another terminal or pgAdmin. Stop or disconnect it, or add `WITH (FORCE)` to the `DROP DATABASE` command, which closes the other connections for you.

**`Conflicting migrations detected; multiple leaf nodes in the migration graph`**

If teammates create competing migrations, integrate the latest `main` and review both changes. For compatible operations, run:

```bash
python manage.py makemigrations --merge
python manage.py migrate
```

Review and commit the merge migration. If the schema changes conflict, coordinate with the other developer before applying them. Preserve migrations already merged into `main`.

**`No module named pytest` or `No module named ruff`**

Install the development tools: `python -m pip install pytest pytest-django ruff`.

**Your new endpoint returns `403 Forbidden`**

The request reached your view but was not logged in. See [Trying a Protected Endpoint](#trying-a-protected-endpoint).

**Your new endpoint returns `404 Not Found`**

The path is not routed. Check that the route is in the app's `urls.py`, that the URL ends with `/`, and that no other app already uses the same path (all apps share `/api/`). With `DJANGO_DEBUG=True`, the 404 page lists every pattern Django tried.

---

# CI

GitHub Actions runs automatically for pull requests into `main`.

Frontend CI checks:

```text
npm ci from lockfile
ESLint
Vitest
Vite build
```

Backend CI checks:

```text
pip dependencies
Ruff
Django system checks
migration check
temporary PostgreSQL 18
migrations
pytest
```

Both frontend and backend CI jobs always run. Missing project files fail the checks rather than causing a job to be skipped.

Both test runners must discover tests and pass. An empty suite fails CI, including pytest exit code 5. A passing suite must still include meaningful coverage for each implemented feature.

---

# Documentation

| Document | Purpose |
| --- | --- |
| [AGENTS.md](../AGENTS.md) | Planning, approval, verification, and Git workflow for developers and coding agents, and which documents to read for each kind of change |
| [Architecture.md](Architecture.md) | Architecture decisions, diagrams, authentication direction, deletion strategy, migration rules, CI behavior, and database environments |
| [Backend.md](Backend.md) | Backend code conventions and pending decisions |
| [database.md](database.md) | Database schema, constraints, business rules, and permission policy |
| [Frontend-Standards.md](Frontend-Standards.md) | Frontend code conventions |
| [UI-Design.md](UI-Design.md) | Approved UI design: pages and routes, design tokens, shared components, and design vs. data model differences. The prototype source is in [design/prototype/](design/prototype/) |
| [Quality.md](Quality.md) | Splitting feature work, merge gates, Definition of Done, and PO acceptance |


### Assigning application roles

Apply migration `users.0002` with `python manage.py migrate` before using the updated authentication API. It assigns `ADMINISTRATOR` to all existing accounts, matching the confirmed current dataset, without changing their Django staff/superuser flags. New users require an explicit `TECHNICIAN`, `FACULTY`, or `ADMINISTRATOR` role; there is no default. Only active Technician accounts can access the EMS; Faculty and Administrator roles are not EMS access roles. Select roles in Django admin only for deployment administration. `python manage.py createsuperuser` also prompts for the role (enter its uppercase stored value).

Login and `/api/auth/me/` return `role` and `role_label` for the sidebar. Only active Technicians can sign in or access protected EMS APIs; existing sessions are denied when an account is deactivated or its role is changed. Django enforces this policy regardless of frontend visibility. Django admin still requires staff status, and assigning any application role alone does not grant it.


## Analytics reporting

Analytics is read-only and available to active Technicians using Django session authentication. Inventory owns
`GET /api/analytics/availability-summary/`; lending owns `GET /api/analytics/options/`
and `GET /api/analytics/lending/`. Lending also provides
`GET /api/analytics/exports/` for selected reports in one Excel workbook.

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

Export to Excel opens a report-selection dialog, initially selecting the active
tab and current applied filters. Users may select multiple reports or all data.
Django generates the workbook with `openpyxl==3.1.5`, included in requirements;
run the normal pinned requirements install after pulling this change. See
[Excel export](Backend.md#excel-export) for the API and workbook contract.

Analytics fetches fresh data when opened or revisited, when the selected report
or applied filters change, and on error retry. Changing a filter control alone
does not fetch until Apply Filters is used. Downloads fetch fresh data separately.
The page does not poll or refresh on browser-window focus. See
[refresh behavior](UI-Design.md#analytics-data-refresh) for details.


### First Technician initialization and recovery

After applying database migrations, an authorized deployment operator
creates the first EMS Technician account using:

    python manage.py create_initial_technician

Credentials are entered interactively. Passwords are not echoed or
stored in plaintext. The account is an ordinary active Technician
with the same EMS permissions as other active Technicians.

Initialization is restricted to authorized server operators.
There is no public initialization endpoint or separate React
administrator dashboard.

A persistent database record prevents repeated initialization,
including after account deletion. Account creation and initialization
are committed in one transaction with a database row lock.

Existing installations containing Technician accounts are marked
as initialized during migration.

#### Emergency recovery

If Technician access is lost, an authorized deployment operator
must verify the recovery request, back up the database, and use
restricted Django administration to restore an existing Technician
account or reset its password.

For password recovery of an existing account:

    python manage.py changepassword <technician_username>

Restore the existing account rather than deleting or replacing it,
preserving its related history. Do not grant staff or superuser
privileges to an ordinary EMS Technician.

If no Technician record remains, an authorized deployment operator
must perform controlled account recovery through restricted Django
administration, documenting the reason and actions taken.

Do not reset or delete the initialization-state record to bypass
the one-time setup restriction.
