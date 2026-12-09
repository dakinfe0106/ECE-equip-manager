# UI Design Guide

The approved UI design for the EMS is the [ECE Equipment Manager Figma Make prototype](https://www.figma.com/make/NhYNOA100NYj2W4zcxjSzc/ECE-Equipment-Manager). Open it to click through the screens. Its source is copied into [design/prototype/](design/prototype/) so agents can read it. All new frontend work follows it. This guide says what to take from the prototype, how to build it in our codebase, and where the design and the data model disagree.

Code conventions are in [Frontend-Standards.md](Frontend-Standards.md). Business rules are in [database.md](database.md).

## 1. How to use the prototype

- [App.tsx](design/prototype/App.tsx) shows every page, modal, and interaction. [index.css](design/prototype/index.css) holds the exact colors, sizes, and spacing.
- It is a **reference for look and behavior, not code to copy**. It is one file with mock data and fake login, and it is not built, linted, or tested.
- Rebuild each screen with our patterns: React Router routes, `features/<name>/` API calls, Tailwind with the tokens in section 3, and shared components in `src/components/ui/`.
- When the design and [database.md](database.md) disagree, database.md wins until the team approves a change (section 7).
- When the Figma design changes, export it again, replace the files in `design/prototype/`, and update this guide in the same pull request.

Do not copy these prototype habits:

- Mock data, demo accounts, or client-side "login" checks. Data and authentication come from Django.
- Page switching with `useState`. Every page is a route (section 2).
- Filtering and searching in the browser. The API does search, filtering, and pagination.
- `window.confirm` and `window.alert`. Use the confirmation modal (section 5).
- `new Date().toISOString().slice(0, 10)` for "today". It gives the UTC date. Use the local date.
- `any`, module-level data mutated in place, and global element selectors such as `table` or `header`.

## 2. Pages and routes

The sidebar has a **Workspace** group and, for Technicians, a **Technician management** group. Create and detail screens are modals, not separate routes.

| Sidebar label | Route | Who sees it | Main API resource |
| --- | --- | --- | --- |
| (Sign-in screen) | `/login` | Everyone | `auth/` (implemented, [Backend.md §6](Backend.md#6-authentication-endpoints)) |
| Dashboard | `/` | Everyone | Implemented inventory summary at `/api/dashboard/`. |
| Assets | `/assets` | Everyone; Faculty read-only | `assets/`, `categories/`, `equipment-types/`, `certifications/`; Technicians and Administrators can open Manage Categories & Types to search, include archived categories/types, and archive or restore them. The active asset list excludes archived assets; Include Archived reveals them with a separate Archived badge and operational-status badge. |
| Lending | `/loans` | Technician, Administrator | Loan history, checkout, return, and extension workflows are integrated. Supports general search and filters, exact asset history, and borrower-specific history; either exact history filter can be cleared independently. |
| Borrowers | `/borrowers` | Technician, Administrator | Active borrower list with search, backend-applied eligibility/standing/open-loan filters, manual registration, editable Borrower Name, and reviewed damage incident history/management. The compact table shows UNB ID, borrower name, eligibility status, standing, and count of open loans; long names truncate visually while remaining available in full. Effective names use a saved display name, then existing first/last names, then imported username. Eligibility is provisional: Eligible means current annual authorization, no overdue open loans, and fewer than three unresolved reviewed damage incidents; Ineligible means a known restriction; Unavailable means a required input is unknown. This status is separate from equipment-specific certification checks performed during checkout. View Borrowing Records opens Lending with an exact borrower-specific UNB ID filter, independent from general search. Certifications can be assigned in Borrower Details and the Add Borrower form. |
| Maintenance | `/maintenance` | Technician, Administrator | `maintenance-records/`; create, view, and completion workflows are integrated. Supports exact asset history filters and preselected-asset maintenance creation from Asset Details. |
| Analytics | `/analytics` | Everyone | Availability, utilization, borrowing, and borrower analytics APIs. |
| Import & Export | `/import-export` | Technician, Administrator | Annual borrower authorization import from comma-separated `.txt` or `.csv` files with headers `ID,Username,Year`; years must be between 1000 and 9999 and invalid rows are reported without changing the current roster. Equipment spreadsheet import (`.xlsx`) via `assets/import/validate/` and `assets/import/`. Inventory and lending exports are available via `assets/export/` and `loans/export/`. |
| Settings | `/settings` | Technician | Technician self-profile, password change, and account/security help through `auth/` |
| Technician Accounts | `/users` | Technician | `users/` (list, create, deactivate, restore) |
| Forgot password | `/forgot-password` | Everyone | `auth/password/reset/` |
| Reset password | `/reset-password` | Anyone with a valid email link | `auth/password/reset/confirm/` |

- Roles follow [database.md §5](database.md#5-permissions-scope). The prototype only demos Administrator and Technician; Faculty see view-only pages with no create, edit, or workflow buttons.
- Borrower search matches name, imported username, or UNB ID. The compact toolbar keeps search and Filters together on desktop. Filters opens a right-aligned popover with Eligibility Status, Standing, and Active Loans; its options remain drafts until Apply Filters is clicked. Applying filters submits them with the current search and returns to page one. Reset clears and applies all filters while retaining the search text and applied search. Closing without applying (close button, outside click, or Escape) discards draft filter changes. The button displays the number of applied filters. The popover remains within the viewport on small screens and is not clipped by the results panel; focus moves into it when opened and returns to the Filters button when dismissed with Escape or its close/apply controls. The backend filters before pagination. Borrower eligibility is explicitly provisional under currently implemented annual-authorization, overdue-loan, and reviewed-damage rules; it does not verify or imply equipment certifications. The prototype's sample eligibility/certification values are synthetic; the implemented borrower details use backend status values and do not display unprovided certification or loan details.
- Use query parameters for filters so links work, for example dashboard cards linking to `/loans?status=overdue`.
- **Demo navigation:** `/categories` and `/equipment-types` are not standalone routes. Technicians and Administrators manage taxonomy from the Manage Categories & Types modal on `/assets`; it supports search, Include Archived, archive/restore actions, dependency counts, and blockers. Asset forms continue to use active categories and types only. `/assets/new` remains the working Add Asset route.
- **Certification requirements:** Technicians and Administrators can maintain the certification catalog and equipment-type requirements from asset workflows. Borrower certifications are assigned in Borrower Details and Add Borrower. Checkout displays missing required certifications, disables the checkout action when needed, and repeats validation on the server. Certification expiry rules are not implemented.
- **Technician Accounts:** the page is available only to active Technicians. It lists Technician accounts (including inactive accounts), supports search and status filtering, creates and edits accounts, and provides confirmation dialogs to deactivate or restore accounts. Restoration reactivates the existing account, preserving credentials and history; self-deactivation and deactivation of the last active Technician are blocked. The prototype's mixed-role Users & Access table and UNB ID field are not used; the account form requires first name, username, email, and password with confirmation, while last name is optional.
- **Settings and access:** Settings, profile, password, and Technician account operations are enforced by Django as well as frontend route guards.
- **Sidebar:** the desktop sidebar follows the prototype at 248px, with the brand mark, Workspace links, Technician management group, and signed-in profile/sign-out footer. Below 760px it retains an accessible 60px icon rail; a slide-in menu remains future work.

## 3. Design tokens

Add these to the `@theme` block in `frontend/src/index.css` when you first restyle a screen, then use them as Tailwind classes (`bg-primary`, `text-muted`, `border-line`). Do not repeat raw hex values.

```css
@theme {
  --font-sans: Inter, ui-sans-serif, system-ui, sans-serif;

  --color-primary: #2f6fed;        /* buttons, links, active tab, focus */
  --color-primary-hover: #245fcf;
  --color-primary-soft: #edf3ff;   /* focus ring, selected option */

  --color-page: #f5f7fa;           /* app background */
  --color-line: #e6eaf0;           /* card and header borders */
  --color-divider: #edf0f4;        /* table rows, panel sections */
  --color-input: #d9dee6;          /* input borders */

  --color-heading: #101828;
  --color-body: #344054;
  --color-muted: #697586;
  --color-subtle: #929baa;

  --color-role: #416598;         --color-role-soft: #edf3fc;
  --color-avatar: #2759b1;       --color-avatar-soft: #e7edfa;

  --color-sidebar: #101b2b;
  --color-sidebar-hover: #19283c;
  --color-sidebar-active: #2767d8;
  --color-sidebar-text: #aab5c4;
  --color-sidebar-muted: #8491a3; --color-sidebar-label: #68778b;
  --color-sidebar-line: #283447;  --color-sidebar-shadow: #081323;
  --color-sidebar-avatar: #263d5d; --color-sidebar-avatar-text: #bcd0ec;
  --color-brand-start: #4285f4;   --color-brand-end: #2057c8;

  --color-success: #087c68;  --color-success-soft: #e8f7f1;
  --color-warning: #a15c07;  --color-warning-soft: #fff3d9;
  --color-danger:  #b42318;  --color-danger-soft:  #feebea;
  --color-neutral: #667085;  --color-neutral-soft: #eef0f3;
  --color-violet: #7047bf;   --color-violet-soft: #f0eafa;
  --color-chart-available: #2aa580;
  --color-chart-maintenance: #f2a134;
  --color-chart-retired: #a5aebb;
}
```

Other values from the prototype:

- **Radius:** controls 8px, cards 11px, modals 13px, badges fully rounded.
- **Type:** page title 27px bold; panel and modal titles 14px; body and table text 11–12px; field labels 10px; table headers 9px uppercase.
- **Layout:** sidebar 248px fixed; sticky header 66px; content max width 1500px with 34px padding.
- **Breakpoints:** 1050px (metric cards go to two columns), 760px (the current sidebar uses an icon rail; a slide-in menu is planned), 520px (single column, full-width primary button).

## 4. Shared components

Build each one in `src/components/ui/` the first time a feature needs it, then reuse it. Each one matches the prototype component or class with the same name.

| Component | Use |
| --- | --- |
| `AppShell` (`Sidebar`, `Header`) | Layout: sidebar, breadcrumb header with role chip, `<Outlet />` |
| `PageIntro` | Page title, one-line description, primary action on the right |
| `Panel` | White card that holds a toolbar and table, or a chart |
| `Button` | Variants `primary`, `secondary`, `danger`, `link` |
| `Badge` | Status pill (colors in section 6) |
| `Dropdown` | Labelled select used in forms and filters |
| `SearchFilters` | Search box on the left, **Filters** popover on the right |
| `DataTable` | Table with clickable rows; IDs in monospace |
| `Modal`, `ConfirmModal` | Create forms, record details, confirmations |
| `Toast` | Bottom "Success" notice that hides after a few seconds |

Category and equipment-type components are presented in the Manage Categories & Types modal on Assets. Keep this management entry point in the Assets workflow; do not add standalone routes unless the navigation design is deliberately changed.

## 5. Interaction patterns

- **List pages:** `PageIntro` → `Panel` with `SearchFilters` → `DataTable`. Clicking a row opens the record's detail modal. Show an empty-state message when there are no results.
- **Create:** a modal titled with the action (for example "Add Asset"), with a two-column form. Required fields end with `*`. The footer has **Cancel** and a primary button named for the action ("Save Asset", "Confirm Checkout").
- **Details:** a modal with status badges at the top and editable fields below. Fields the user cannot edit are shown as disabled inputs labelled "· Read only" or "· System controlled". **Save Changes** is enabled only after something changes. Closing with unsaved changes asks for confirmation. After saving, show an inline success message.
- **Workflow actions** (Checkout, Start Maintenance, Process Return, Complete Maintenance) are separate from asset lifecycle controls. The backend still enforces every state rule.
- Asset Details opens the existing Lending and Maintenance workflows with the selected asset. Lending history uses an exact `asset_id` filter; maintenance history uses the existing exact filter. Authorized users can view history for retired or archived assets, while checkout and maintenance actions remain restricted by asset state and permissions.
- **Asset lifecycle:** Asset Details groups Retire, Reactivate, Archive, and Restore under **Asset Lifecycle**, with current-state guidance and confirmation before each change. Retire is available for Available assets; Reactivate is available for Retired assets and returns them to Available. Archive is available for Available or Retired assets without open loans or maintenance; it hides the asset but preserves its operational status and history. Restore returns the same asset with its prior status and is unavailable while its equipment type or category is archived. Archived and Retired are shown as separate badges. Lifecycle actions are available to Technicians and Administrators; Faculty remain read-only.
- **Destructive actions:** a `danger` button opens a `ConfirmModal` that says what happens and that the record can be restored and its history is kept.
- **Errors:** show a block titled "Unable to …" with the message from the API (see [Frontend-Standards.md §3](Frontend-Standards.md#3-calling-the-api)).
- **Header:** `components/layout/Header.tsx` is shared by all signed-in routes. It shows the current route name, the backend `role_label`, and the first two letters of the user's display name (falling back to username), uppercased with whitespace ignored. Both header and sidebar use this rule (for example, Admin User becomes AD). The header stays visible while the page body scrolls. On narrow screens the breadcrumb brand and notification placeholder are hidden to keep the page name and role readable.
- **Notifications:** the approved header includes a disabled bell labelled "Notifications (coming soon)". Notification behavior is not designed yet; there is no unread indicator or notification API integration.
- **Dashboard inventory:** Four summary cards and the availability chart use active inventory totals from `/api/dashboard/`. Available, On Loan, and Maintenance reconcile to the active total. The dashboard refreshes on entry, offers Retry after a failed inventory request, and shows an empty chart state for zero assets.
- **Lending previews:** Technicians and Administrators see the overdue loan count, up to four active returns due today through seven days from today, and the four most recent loan records. Lending loading and unavailable states are independent of inventory. Cards link to the existing Assets, Lending, and Maintenance pages where the user's role allows access.
- **Summary card navigation:** The entire surface of each card with an authorized destination is a single link. Linked cards show hover and keyboard focus feedback and open with Enter. Cards without an authorized destination are static.

| Dashboard card | Destination |
| --- | --- |
| Total Assets | `/assets` |
| Available Assets | `/assets?status=Available` |
| Assets On Loan | `/loans?status=on_loan` |
| Overdue Loans | `/loans?status=overdue` |
| Under Maintenance | `/maintenance?status=in_progress` |

The destination's status control reflects the URL on entry, refresh, and browser history navigation. Changing or clearing the status updates the URL and resets pagination. Lending's Active filter includes all open loans, including overdue loans, and combines with the borrower-specific filter. The Under Maintenance card counts assets in that inventory status. Its destination shows open maintenance records, so a damaged return can count on the dashboard before its maintenance record is created.

## 6. Labels and badges

The API stores exact values ([database.md](database.md)); the UI shows friendly labels. Keep one mapping per field in the feature's `api.ts` and never send labels back to the API.

| API value | Label | Badge |
| --- | --- | --- |
| `Available` | Available | success |
| `On_Loan` | On Loan | warning |
| `Under_Maintenance` | Under Maintenance | danger |
| `Retired` | Retired | neutral |
| `Preventative-care` | Preventative Care | — |
| `Software Service` | Software Service | — |
| `Intact` / `Damaged` | Intact / Damaged | — |
| `is_deleted = true` | Archived | neutral |

Other badges: overdue, Urgent, final damage warning, and damage-ineligible use danger; active loans, High, in-progress maintenance, and first damage warning use warning; completed and inactive use neutral; no damage warning, damage-eligible, good standing, and active use success. The legacy `negligent_damage_flag` remains available for API compatibility but is hidden from the borrower interface and is not used to calculate incident warnings or eligibility.

**Archive** in the UI means setting `is_deleted` through the asset archive action; it does not physically delete the asset or use `DELETE`. **Restore** clears `is_deleted` on the same record ([Backend.md §5](Backend.md#5-soft-deletion)). Archived assets remain visible behind an active **Include Archived** option, including when their equipment type or category is archived.

## 7. Where the design differs from the data model

Until the team decides, build what database.md supports and leave the extra design elements out. Record each decision here and in database.md.

| Design shows | Docs currently say | Until decided |
| --- | --- | --- |
| Required certifications typed on each asset | Certifications belong to the **equipment type** | Show the type's certifications read-only on the asset |
| Overall borrower eligibility (Eligible/Ineligible) and a per-term eligible-borrowers import | Annual authorization list import, overdue and damage restrictions are implemented; equipment-specific certifications are checked during checkout | Show provisional Eligible when current annual authorization exists, there are no overdue open loans, and fewer than three unresolved reviewed damage incidents exist. Show Ineligible for a known restriction and Unavailable when a required input is unknown. Explain that this general status is separate from equipment-specific certification checks at checkout. |
| Reviewed damage incidents, warning count, edit, and resolution | Persistent `DamageFlag` history and edit audit are implemented; `negligent_damage_flag` remains a separate legacy boolean | Show unresolved reviewed incidents and resolved history; only unresolved incidents count toward damage-based warnings |
| Damage-incident resolution reason and audit metadata | Resolution reason and authenticated resolver are stored; editor, timestamp, and changed fields are audited | Show resolved-by name (username fallback), resolution time, and reason as read-only history; damaged returns do not create incidents automatically |
| Maintenance notes and return notes | No such fields | Leave them out |
| Only Administrators archive and restore assets | Inventory lifecycle permissions allow Technicians and Administrators to manage assets | Use the same lifecycle permission boundary as retire/reactivate; Faculty are read-only |
| Borrower last name required | Last name optional | Optional |
| Return marked Damaged has no maintenance option | Return may go straight to maintenance if damaged | Ask the PO before building returns |
| No Categories or Equipment Types pages; they are created inline from the asset form | Category and type names must be managed, archived, and restored | Keep them off standalone routes. Provide Manage Categories & Types from Assets, with search, Include Archived, confirmation dialogs, status indicators, and dependency blockers. Archive a category only after all its types are archived; archive a type only after all its assets are archived. Restore a type only after its category is active. |
| Category and equipment type can be changed on an existing asset | The asset edit API accepts `name`, `serial_number`, and `acquisition_date` only | Show category and type read-only in the details modal |
| Asset search matches ID or name | The API's `search` matches the Asset ID or name | Decided: search by ID or name |
| Assets page has View by (category, type), a Filters popover (category, type, status), and Include Archived | The API supports status filtering; the current popover has category and equipment type only, and the list returns active assets by default | View by groups assets in the frontend. Include Archived is interactive and requests archived records without changing the existing filters |


### Analytics page

The four reference report tabs use live data, category/type/checkout-year filters,
Apply Filters, and Reset Filters. Filter selections are stored in query parameters.
Availability is a current snapshot; its year selection affects only the lending
summary below it. Other reports use distinct charts and explicit metric definitions
from [Backend.md](Backend.md#analytics-reporting). Export to Excel opens a native
dialog with report checkboxes (active tab selected), Select all, and current-filter
or all-data scope. The applied filters are shown before downloading. Download Excel
requires a selected report, prevents duplicate requests, supports cancellation,
and shows progress/errors. Clicking the backdrop, Cancel, or pressing Escape closes
the dialog and cancels any pending download. Clicking inside the dialog keeps it open.
The three filter controls match the Assets view selector's custom chevron, rounded
border, subtle shadow, and primary focus ring, retaining native select behavior.
One workbook contains the selected report worksheets
and an Export details sheet. Charts have textual counts and responsive layouts; loading,
empty, and retryable error states replace mock data.

### Analytics data refresh

- Entering Analytics, including returning from another application page, fetches
  the filter options and current report from Django.
- Switching report tabs or changing the applied URL filters starts a new fetch.
  Filter controls are drafts until Apply Filters is used. A request is not forced
  if those actions leave the URL unchanged.
- Reset Filters returns to defaults and fetches if the URL changes; Try again starts
  a new request after an error. Stale requests are cancelled or ignored.
- A loan saved to Django is included the next time Analytics is fetched, provided
  it matches the applied checkout year, category, and equipment-type filters.
- No background polling or refresh-on-focus is implemented. Changes by another
  user or browser tab do not automatically update an already-open report.
- Download Excel requests a fresh workbook using the selected export scope.
  It may include newer data than a chart loaded earlier.

### Import & Export page

The page has Import Records and Export Records tabs; `?tab=export` opens Export Records.
Import Records shows the annual borrower authorization-list upload and the equipment
spreadsheet import side by side. Annual list uploads accept comma-separated
`.txt` or `.csv` files with the exact `ID,Username,Year` header and a four-digit Year
from 1000 through 9999; invalid uploads report file/row errors and do not replace the
current authorization list or display success results. The upload uses the **Import
Borrowers** action. On success, a compact year confirmation, **View Borrowers** link,
and four statistic cards show new borrower records, existing matches, total
authorizations, and authorizations removed. A single **View Reconciliation Details**
action reveals the newly enrolled/newly authorized, deauthorized, and outstanding-loan
lists, with effective display names, UNB IDs, enrollment classification, and empty
states. When deauthorized borrowers have open loans, a compact warning shows those
borrowers, open-loan counts (including overdue loans, excluding returned loans), and
exact borrower-filtered Lending links; the warning is hidden when there are none.
The equipment spreadsheet import follows Upload, Validate, Import. **Validate** shows a
preview (To add, Already in inventory, Rejected, added per type, new categories and
types, ON LOAN rows, rejected rows) and saves nothing. When the preview has IN REPAIR
rows, an **Assign repairs to** select is required (defaults to the signed-in
Technician); with no active Technicians, a message replaces it. **Confirm Import** is
enabled only after a preview that adds rows, and a line beside the buttons says what is
still needed. Choosing another file requires validating again. **Cancel** clears the file and summary.
Export Records shows
an Inventory card and a Lending Records card, each with its own Export to Excel button
instead of the prototype's checkboxes and single button. Each button shows progress,
prevents duplicate requests, and shows a success or error message. The prototype's other
export types and date range inputs are not built.
