# v0.16 forms contract (two parallel parts)

Owner's request (2026-12-03): build forms improvements 1–6 below. Then an overnight user-flow audit runs.
Conventions as in docs/V015-CONTRACT.md: repo style, monochrome (AGENTS.md), marked hook lines
(`// v0.16 <part>:`), tests for everything, `npm test` green **against Postgres** (`docker compose up -d db`
is already running on 127.0.0.1:5433 — the user's live app uses database `sheets` there: NEVER touch that
database; tests create their own throwaway databases automatically via SHEETS_TEST_DATABASE_URL), audit every
write. Never stop/rebuild the user's containers (`sheets-app-1`, `sheets-db-1`) or use port 4317.
For manual checks run `node server.mjs` on the host with `PORT=<45000-45999>`,
`DATABASE_URL=postgres://sheets:sheets-local-dev@127.0.0.1:5433/<your own new database>` (create it with
`docker compose exec -T db createdb -U sheets <name>`, drop it when done), `FILES_DIR` and
`SHEETS_UPLOAD_TMP` in a temp folder.

Today: lib/forms.mjs (model, validation, buildSubmission), public/form.js + form.css (the /f/<id> page),
the builder `formBuilder()` and Forms page `formsPage()` in public/app.js, submission route in server.mjs,
form files sent as base64 then swept into storage by lib/files-http.mjs.

## Part P: submission pipeline + form page (lib/forms.mjs, public/form.js, server)
1. **Hidden default values**: per form, `defaults: {columnId: value}` applied to every new row (e.g.
   Status = Open, Project = Harbor View); validated against the column type; not shown on the form. Plus
   `nameColumnId` (the submitter's name, or the signed-in user's name, goes into this column instead of only
   a comment) and `filesColumnId` (uploaded files go into this Files column — type key `image` shown as
   "Files" — instead of row attachments only). Signed-in submitters: prefill/lock their name.
2. **Real file uploads on the form**: use the v0.15 storage (resumable `/api/uploads` or streaming
   `/api/files`) instead of base64; per-form `maxFiles` (default 10) and max size (default 200 MB, capped by
   SHEETS_MAX_FILE_MB); a large **Take photo** button (camera capture on phones) plus **Choose files**,
   drag and drop, thumbnails with remove, progress bars; images downscaled client-side only when the form
   says so (`shrinkPhotos`, default on, max 2560 px). Uploads made before submit must be tied to the
   created row on submit and cleaned up if the form is abandoned (reuse the files cleanup).
   Permissions for uploads from a form: anyone who may submit the form (signed-in or public form).
4. **Update an existing row** mode: `mode: 'create'|'update'`. Update forms first ask the person to pick
   a row (searchable by the primary column and up to 2 chosen "lookup" columns, e.g. Unit / Item; optional
   filter so only matching rows are offered, e.g. Status ≠ Done), then show the questions prefilled with the
   row's current values; submit writes only the answered fields (audited as a form update, row history
   shows it). Optional `appendColumnId`: a long-text column where each submission appends a dated line
   (daily progress log) instead of overwriting.
5. **Email on submission**: per form `notify: {to:[people ids or emails], includeAnswers:true}` using the
   existing outbox/mailer + per-user notification prefs (add a `formSubmissions` pref key, default on);
   inbox item too. Subject "New response: <form name>", body lists the answers + link to the row.
Expose settings via a pure helper module (e.g. lib/form-settings.mjs: defaults, validation, normalization)
that Part Q's builder imports. Keep old forms working unchanged (migration-free defaults).

## Part Q: builder + forms page (public/app.js builder → new module public/form-builder.mjs)
3. **Builder redesign**: move `formBuilder()` into `public/form-builder.mjs` (one hook line in app.js).
   Drag-to-reorder questions (and keyboard up/down), `order` stored on the form; **sections** (title +
   optional description, act as page breaks on phones — store as `items:[{type:'section',...}|{type:'question',columnId}]`
   while keeping `columnIds` in sync for old code); **branding**: optional logo/cover image (stored via
   v0.15 file storage), accent stays monochrome. Live preview pane (desktop) of the form as respondents see
   it. Builder tabs: Questions · Settings (Part P's options: defaults, name/files columns, mode, notify,
   files limits, public, success message) · Share (link, QR code using lib/qr.mjs, public toggle).
   Part P owns the semantics; you own the UI. Agree via lib/form-settings.mjs (Part P creates it; until
   then stub the shape from this contract and swap at merge).
6. **Safe delete**: confirmation that names the form and warns that its link stops working (with response
   count if available); deleted forms go to **Trash** (new trash kind `form`, restore puts it back on its
   sheet with the same id so old links work again). Also: duplicate form, and a "Close form" toggle
   (`closed:true` → the page says it's not accepting responses) as the non-destructive alternative.
Also fix the form-related audit findings where they fall in your files: VIEW-02 (delete), VIEW-24 (forms
include every column by default → new forms start with only required/primary columns ticked),
VIEW-26 (mark the empty required field), VIEW-27 (hide unused "Show only when" controls behind
"Add condition"), VIEW-39 (forms empty state).
