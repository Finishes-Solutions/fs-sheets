# v0.14 build contract: access, fixes, trash, notifications, new column types

Five parts are built in parallel from the same commit and merged. This file is the agreement between
them. v0.13 (users, permissions, audit, admin, ⌘K) is described in `docs/USERS-AUDIT-CONTRACT.md`;
read it first. If a part must diverge from this file, say so in its report.

Out of scope for now: Microsoft 365 / Entra ID sign-in.

## Conventions (same as v0.13)

- Repo style: dense one-line functions, ES modules, `node:sqlite`, **no new npm dependencies**.
- Monochrome UI only (AGENTS.md). Meaningful error/state indicators may use color sparingly.
- New logic goes in **new modules**. Edits to `server.mjs`, `public/app.js`, `lib/columns.mjs` are small,
  clearly marked hook lines with a comment `// v0.14 <part>:` so merges are easy.
- Every change gets tests in `test/`. `node --test` must stay green.
- Worktrees have no `node_modules`: run `npm ci` first, or server-spawning tests crash and hang.
- Shared browser modules must be added to the `shared=[...]` whitelist in server.mjs.
- Audit: every new kind of write goes through `save()` (diffed automatically) or `audit.log({...})`
  for non-state writes. Use dotted action names.

## Part E: access (groups, request access, viewer read-only, access overview)

- **User groups.** Tables `groups(id, name UNIQUE NOCASE, description, created_at, created_by)` and
  `group_members(group_id, user_id, PRIMARY KEY(group_id,user_id))`. `shares` gains principal groups:
  add `principal_type TEXT DEFAULT 'user'` ('user'|'group'); a group share applies to every member.
  Effective role = highest of user shares and group shares (workspace or sheet). Admin UI: a **Groups**
  tab in Admin (create, rename, delete, members). Share dialog can pick a user or a group.
  API: `GET/POST /api/admin/groups`, `POST /api/admin/groups/:id` (`{name?,description?,addUserIds?,removeUserIds?,delete?}`).
  Audit: `group.create|update|delete|member_add|member_remove`.
- **Access overview.** Admin → Permissions gets an "Everyone's access" matrix view: rows = users, columns =
  workspaces (and expandable sheets), cell = effective role and its source (direct / group name / admin).
  Exportable as CSV. API: `GET /api/admin/access` → `{users, workspaces, sheets, cells:[{userId,resourceType,resourceId,role,via}]}`.
- **Request access.** A signed-in user opening `/sheets/<id>` (or a workspace) they can't view sees a clean
  "You don't have access" page with a **Request access** button (optional message, role viewer/editor).
  Owners/admins of that resource (or system admins if none) get an inbox item + email (existing notify
  machinery) with Approve (grants the share) / Decline. API: `POST /api/access-requests`,
  `GET /api/access-requests` (ones I can decide), `POST /api/access-requests/:id` `{decision:'approve'|'decline',role?}`.
  The server must not reveal a hidden sheet's name to the requester (show "a sheet"). Audit `access.request|approve|decline`.
- **Viewer / commenter read-only UI.** The client knows the user's role on the current sheet (expose
  `myRole` per sheet/workspace in the filtered state or via an endpoint). Viewers: cells not editable, no
  add-row / column edits / paste / delete / drag; a small "View only" badge in the sheet header.
  Commenters: same, but comments allowed. Editors can't delete sheets (owners/admins only).
- **Hidden-sheet formulas.** For non-admins, cross-sheet references to a sheet they can't see evaluate to a
  clear `#NO ACCESS` value (not a generic error), with a tooltip. Don't leak values.
- **Stale shares.** Deleting a sheet/workspace removes its shares (and pending access requests).

## Part F: audit & live fixes + Trash

- Audit log **Item** column shows a human name (sheet/row/column/user/workspace name resolved from the
  entry's details or current state; fall back to the id only when nothing is known). Same in exports
  (add an `item` column to CSV/JSON).
- **Row history** includes `cell.bulk_update` entries that touched that row (filter by
  `details.changes[].rowId`; only show that row's changes in that view).
- **Live refresh:** the sheet History panel and the ⌘K palette refresh when the workspace changes
  while open (use the existing live/SSE events in app.js), without losing the search text or scroll.
- **Trash & restore.** Deleting a sheet, workspace (with its contents), or rows moves them to Trash instead
  of erasing. Trash is a page (`/trash`, add to `pageSlugs` and sidebar bottom) listing deleted items:
  name, type, location, deleted by, when; search; **Restore** and **Delete forever** (owners/admins of
  the item; system admins for all). Items stay 30 days then are purged by a daily job (configurable
  `SHEETS_TRASH_DAYS`). Restoring a row puts it back at its old position/parent if possible.
  Store trashed items in a table `trash(id, kind, name, workspace_id, sheet_id, payload JSON, deleted_by, deleted_at)`;
  `payload` holds the full item so restore is lossless. Audit `trash.restore|purge` (delete itself is
  already audited by the diff). Non-admins see only trash items in resources they can manage.

## Part G: notification settings per user

- Profile menu → **Notification settings**: per user, choose email for mentions, assignments (people
  columns), watched-row changes, approval/update requests, access requests, and the daily digest
  (on/off + hour); and a "pause all email" switch. Stored on the user (users table `notify_prefs` JSON)
  and mirrored into `state.people[].notify` so the existing notify/digest code honours it.
  API: `GET/POST /api/auth/notifications`.
- Admin → Users → edit shows (read-only) the user's notification settings.
- Also own the **account flows** end to end and fix what's broken: change password, sign out, admin create
  user, edit, reset password (signs the user out everywhere), deactivate/reactivate, lockout after 5 tries
  in 10 min. Add API-level tests for each flow if missing.

## Part H: new column types, set 1 (data)

Add to `columnTypes` in lib/columns.mjs with editors, display, validation, sort, filter, formulas,
reports, CSV/Excel export, and import where it makes sense:
- `rollup` **Rollup**: over a `connected` column: aggregate (sum, count, avg, min, max, countIf-filled,
  join) of a chosen column in the linked rows of the other sheet. Read-only, recalculates with the sheet.
- `quantity` **Quantity with unit**: number + unit (SF, LF, EA, SY, CY, HR, plus custom units on the
  column). Stored `{value, unit}` or number with the column default unit; sorts by value; sums per unit.
- `lookupSelect` **Dropdown from another sheet**: options come from a column of a source sheet (live);
  stores the chosen value (and source row id). Shows a warning when the value no longer exists.
- `approval` **Approval status**: Pending / Approved / Rejected / Changes requested, with who and when;
  only people listed as approvers on the column (or sheet owners) can change it; ties into the existing
  approvals machinery in lib/approvals.mjs where possible.

## Part I: new column types, set 2 (field)

- `image` **Photo / image**: uploads images (reuse attachment storage), shows thumbnails in the cell,
  click to view large with prev/next. Multiple images per cell.
- `signature` **Signature**: draw on a canvas (mouse/touch) or type name; stores image + signer + time;
  once signed it's locked (clearing requires editor and is audited).
- `time` **Time of day** and `hours` **Hours** (h:mm, decimal display option, sums in summaries).
- `barcode` **Barcode / QR**: stores a code string; renders a QR code in the cell / detail view
  (implement a small QR encoder in-repo, no deps); "Scan" button uses the browser BarcodeDetector API
  with camera when available, else manual entry. ⌘K / search finds rows by code.

Parts H and I both append to `columnTypes`: add your entries at the end of the array on **separate
lines** with your marker so the merge is trivial, and keep cell-rendering code in new modules
(`public/columns-data.mjs`, `public/columns-field.mjs`) with a one-line hook in app.js.
