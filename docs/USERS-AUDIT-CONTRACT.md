# Users, permissions, audit, admin, search: build contract (v0.13)

Four parts are built in parallel and merged. This file is the agreement between them. If a part
needs to change something here, say so in its report instead of silently diverging.

## Decisions (from the product owner)

- Sign-in: **email + password** now. Later replaced/augmented by Microsoft 365 (Entra ID) SSO, so
  keep identity behind one module (`lib/users.mjs`) with a `provider` field on the user.
- Roles: **Smartsheet-style**: `owner`, `admin`, `editor`, `commenter`, `viewer`, set on a
  **workspace** (applies to all its sheets) and overridable per **sheet**. Effective role on a sheet =
  the higher of the workspace role and the sheet role. Separately, a system-wide `isAdmin` flag
  unlocks the Admin tab and bypasses all checks.
- Audit: **kept forever**, append-only, cell-level. Never trimmed. Only export takes data out.
- People: the existing `state.people` list is **merged into users**. The users table is the source
  of truth; the server keeps `state.people` in sync (same `id`, `name`, `email`, `notify`) so
  mentions, people columns, inbox and email notifications keep working unchanged.

## Conventions

- Code style follows the repo (dense one-line functions, ES modules, `node:sqlite`, no new deps
  unless essential). Monochrome UI only (see AGENTS.md): white/grays/charcoal, no colored chrome.
- Put new logic in **new modules** and keep edits to `server.mjs` and `public/app.js` to small,
  clearly marked hook lines. Mark each with a comment `// v0.13 <part>:` so merges are easy.
- Every new server module gets tests in `test/`. `npm test` (node --test) must stay green.
- Role order: `viewer < commenter < editor < admin < owner`.

## Part A: auth, users, permissions (lib/users.mjs, lib/permissions.mjs)

SQLite tables (in the main DB):
- `users(id TEXT PK, email TEXT UNIQUE COLLATE NOCASE, name TEXT, password_hash TEXT, is_admin INTEGER, active INTEGER, provider TEXT DEFAULT 'password', created_at, updated_at, last_login_at)`
- `sessions(id TEXT PK /* random 32 bytes, stored hashed */, user_id, created_at, expires_at, last_seen_at, ip, user_agent)`
- `shares(user_id, resource_type TEXT CHECK IN ('workspace','sheet'), resource_id TEXT, role TEXT, created_at, created_by, PRIMARY KEY(user_id,resource_type,resource_id))`

Passwords: `crypto.scrypt` with per-user salt; constant-time compare; login rate limiting.
Session cookie: `sheets_session`, HttpOnly, SameSite=Lax, Path=/, 30 days.

Request context: before routing, the server sets `req.user = {id,email,name,isAdmin}` (or null).
`actor` (used everywhere for "by") becomes `req.user.name`, no longer the `X-Sheets-Tester` header.

Endpoints:
- `GET  /api/auth/me` → `{user:{id,email,name,isAdmin}|null, needsSetup:boolean}` (public)
- `POST /api/auth/setup` `{name,email,password}` → creates the first user as admin; only while no users exist (public)
- `POST /api/auth/login` `{email,password}` → sets cookie, `{user}` (public)
- `POST /api/auth/logout`
- `POST /api/auth/password` `{current,next}` (own password)
- Admin only (`isAdmin`):
  - `GET  /api/admin/users` → `{users:[{id,email,name,isAdmin,active,provider,createdAt,lastLoginAt}]}`
  - `POST /api/admin/users` `{name,email,password,isAdmin}` → `{user}`
  - `POST /api/admin/users/:id` `{name?,email?,isAdmin?,active?,password?}` → `{user}` (cannot remove the last active admin; deactivation kills sessions)
  - `GET  /api/admin/shares?userId=` or `?resourceType=&resourceId=` → `{shares:[{userId,resourceType,resourceId,role,createdAt,createdBy}]}`
- Sharing (system admin, or owner/admin on that resource):
  - `GET  /api/shares/:type/:id` → `{shares:[...], myRole}`
  - `POST /api/shares/:type/:id` `{userId, role|null}` (null removes)

Enforcement:
- With no users yet, every page shows the setup screen. After that, everything except the login/setup
  page, its assets, `/api/auth/*`, and public form routes (`/f/...`, form submit) requires a session.
  This replaces the office access-code gate when users exist (keep access.mjs working only for the
  no-users case, or remove it; report which).
- `GET /api/state` and live events return a **filtered state** for non-admins: only workspaces and
  sheets the user can view (plus reports/dashboards/forms/planning items in those workspaces).
- Saves (`/api/patch`, `/api/state`, undo/redo, imports, etc.) by non-admins must not touch
  resources they can't edit, and must not delete hidden items (merge the hidden parts back in).
  Commenters may only add comments. Viewers can't write. Return 403 with a clear message.
- Creating a workspace makes the creator its `owner`. Creating a sheet requires editor+ on the workspace.
- People sync: creating/updating a user upserts the matching `state.people` entry. On first start
  with existing `state.people` but no users, nothing is auto-created (people get accounts only when
  an admin creates them, matched by email or name, keeping the same person id).
- Client: on load, call `/api/auth/me`. If `needsSetup`, show setup; if no user, show login (monochrome,
  clean). Then set the current name (the existing `testerName`) from the user and remove the
  "tester profile" picker in favour of a profile menu with Change password and Sign out.
- Expose `window.sheetsUser` / an exported getter so other client modules can read the current user.
- Exported helpers other parts use: `effectiveRole(userId, {workspaceId, sheetId})`, `canView`, `canEdit`, `canManage`.

## Part B: audit history (lib/audit.mjs)

Table `audit_log(id INTEGER PK AUTOINCREMENT, at TEXT, user_id TEXT, user_name TEXT, action TEXT, entity_type TEXT, entity_id TEXT, workspace_id TEXT, sheet_id TEXT, row_id TEXT, column_id TEXT, summary TEXT, before TEXT, after TEXT, details TEXT /* JSON */, client TEXT, ip TEXT)` with indexes on `at`, `sheet_id`, `user_id`, `action`, `entity_type`. Append-only: no UPDATE/DELETE code paths. Optional FTS5 on summary/before/after if available.

- `audit.log(entry)` and `audit.logMany(entries)`, exported for other parts (auth events: `auth.login`, `auth.login_failed`, `auth.logout`, `user.create`, `user.update`, `share.set`, `share.remove`).
- Every successful state write is audited by diffing previous vs next state (one choke point, `save()`
  in server.mjs, covering patch, full save, undo/redo, imports, workflows, form submissions, restores).
  Actions use dotted names: `sheet.create|rename|delete`, `row.add|delete|move`, `cell.update`
  (one entry per changed cell with before/after), `column.add|update|delete`, `workspace.*`, `report.*`,
  `dashboard.*`, `form.*`, `automation.*`, `comment.add`, `attachment.add`, `history.undo|redo`, etc.
  Large values are clipped (e.g. 2,000 chars) in before/after; full JSON for structural changes goes in details.
- Endpoints:
  - `GET /api/audit?q=&userId=&action=&entityType=&workspaceId=&sheetId=&from=&to=&limit=&offset=` → `{entries:[...], total}` (system admin)
  - `GET /api/audit/export?<same filters>&format=csv|json` → file download (system admin)
  - `GET /api/sheets/:id/history?q=&limit=&offset=` → that sheet's entries (anyone who can view the sheet; until Part A merges, no check, leave a `// v0.13 audit: permission check` hook)
- Sheet UI: a **History** item in the sheet's menus (and/or toolbar) opens a panel/dialog listing the
  sheet's audit entries (who, when, what, before → after), searchable, paginated, filter by user/action,
  with row/cell context, and an export button for that sheet's history.

## Part C: Admin area (public/admin.mjs, public/admin.css)

- Sidebar **Admin** item, visible only when the current user `isAdmin`; route `/admin` (add `admin:'admin'`
  to `pageSlugs` in lib/routes.mjs; sub-tabs may use `/admin/users`, `/admin/permissions`, `/admin/audit`).
- **Users**: table (name, email, admin, active, last login), search, create user (with initial password),
  edit, reset password, deactivate/reactivate, toggle admin.
- **Permissions**: by user (which workspaces/sheets, role) and by resource (who has access to this
  workspace/sheet); add/change/remove shares with the role picker.
- **Audit log**: system-wide, searchable (free text) with filters (user, action, entity type, workspace,
  sheet, date range), paginated, click an entry for details (before/after/details JSON), export CSV/JSON
  with current filters.
- A reusable **Share** dialog (`openShareDialog(type,id)`) usable from a sheet/workspace menu.
- Uses the API above. Non-admins get 403s; the UI must never show the tab to them.

## Part D: Command palette (public/command-palette.mjs)

- ⌘K / Ctrl+K opens a fast palette (replacing the current `actions.command` modal) that searches:
  sheets, workspaces, folders, reports, dashboards, forms, automations (sheet workflows), portfolios,
  scenarios, DataTables, Dynamic Views, people/users, app pages (Home, Activity, Admin if admin…) and
  common actions (New sheet, New workspace…). Optionally rows by primary column for the current sheet.
- Grouped results, fuzzy-ish ranking, keyboard navigation (↑↓, Enter, Esc), recent items when empty,
  shows the workspace/path for each result, navigates using existing state + `render()`.
- Only searches the state the client has (already filtered by permissions after Part A).
