# Issue #183 — View and manage Technician accounts

`PATCH /api/technicians/<user_id>/` updates an existing Technician account.
The endpoint requires an authenticated active Technician session and retains
Django session-authentication CSRF protection and `Cache-Control: no-store`.
It only edits another Technician's account; use `/settings` to update your own
profile.

The request accepts only the permitted profile fields:
- `first_name` (optional in a partial update; if supplied, must not be blank)
- `last_name` (optional; blank is allowed)
- `email` (optional; if supplied, must be a valid email address or blank)

The response uses the existing `TechnicianAccountSerializer`. Username, role,
password, and active status are not editable through this endpoint. Targets
that do not exist or are not Technician accounts return 404. Faculty,
Administrators, inactive users, and anonymous users cannot use the endpoint.
No model or migration changes are required.

The existing `POST /api/technicians/` creation endpoint retains its
case-insensitive duplicate-username validation. Since username is not an
editable field, an update request cannot rename an account or introduce a
duplicate username.
