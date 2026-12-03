# v0.15 build contract: Docker image + Postgres, file storage, Files column, in-app viewer

Product owner's decisions (2026-12-03):
- Run like AMP's local version (`~/Documents/Code/amp`, read it for reference: docker-compose.yml, Dockerfile,
  src/lib/storage, src/lib/preview, src/components/ViewerModal.tsx): the **app is built into a Docker image**
  and talks to a **Postgres database running in Docker**, data in **named volumes only** (no repo bind mounts).
- **Much larger storage**: files are not stored inside the workspace JSON any more. Files of hundreds of MB
  (and multi-GB video) must upload, stream and download without loading into memory.
- The **Photo / image column becomes a general Files column**: any file type, many per cell.
- Files open in a **polished, app-rendered viewer** (not the browser's raw PDF/plain viewers): images, PDF,
  Word, Excel, PowerPoint, Markdown, text/code, CSV, JSON, video, audio; anything else gets a clean file card.
- **No DWG preview** (download only). No Microsoft 365 sign-in yet.

Conventions: as in docs/V014-CONTRACT.md (repo style, monochrome UI per AGENTS.md, tests for everything,
`node --test` green, marked hook lines `// v0.15 <part>:`, audit every write). New npm dependencies ARE allowed
in this round where they are the right tool (e.g. `pg`, `pdfjs-dist`, `mammoth`, `busboy`); say which and why.
Worktrees have no node_modules: run `npm ci` first.

## Part J: Docker image + Postgres (owner of the database layer)

- `compose.yaml` (project `name: sheets`): services `db` (postgres:17, healthcheck, `127.0.0.1:${SHEETS_PG_PORT:-5433}`),
  `app` (built from the repo Dockerfile, depends_on db healthy, `127.0.0.1:4317:4317`), optional `blob`
  (Azurite, profile `blob`). Named volumes `sheets-pgdata`, `sheets-files`. No source bind mount in the default
  compose; keep a `compose.dev.yaml` override for live-reload development (source mount + `npm run dev`).
- Dockerfile: multi-stage like AMP's (deps layer from lockfile, runtime as non-root `node`), python3 +
  openpyxl kept for Excel import/export. The loopback/socat trick is no longer needed now that sign-in exists;
  remove it and make the office access-code gate a no-op whenever users exist (it already is) — verify.
- Replace `node:sqlite` with Postgres via `pg` everywhere (lib/store.mjs, audit, users/sessions/shares, groups,
  access requests, trash, outbox/notify, history/redo, versions, folder imports, app_meta, instance lock →
  use a Postgres advisory lock). Async throughout; keep every module's public behaviour and all tests
  (tests run against a real Postgres: `SHEETS_TEST_DATABASE_URL`, each test file in its own throwaway
  database/schema; document how to start it: `docker compose up -d db`).
  Audit log stays append-only (trigger rejecting UPDATE/DELETE) with full-text search via Postgres
  (`tsvector` + `pg_trgm` for substring search). Migrations: a small ordered `migrations/` runner.
- `DATABASE_URL` config; one-time importer `npm run import-sqlite -- <path.sqlite>` that copies an existing
  SQLite database (state, sheets, users, audit, trash, everything) into Postgres. Verify on a copy of
  `data/fs-sheet.sqlite` (copy it first; never modify the original).
- Backups: `npm run backup` → `pg_dump` custom-format file + files volume tarball, documented restore.
- File metadata table `files` is created by Part K's migration file (see below); Part J owns the runner.

## Part K: file storage + Files column (server and grid)

- Storage provider interface like AMP's (`lib/storage/`): `local` (directory `FILES_DIR`, default
  `/data/files` in Docker) and `azure-blob` (Azure Blob / Azurite via `@azure/storage-blob`), chosen by
  `STORAGE`. Content-addressed or id-addressed objects; streaming put/get with HTTP Range support.
- Table `files(id uuid pk, name, mime, size bigint, sha256, storage_key, created_by, created_at, sheet_id,
  row_id, column_id, deleted_at, preview_status, thumb_key, meta jsonb)` — ship it as
  `migrations/0xx_files.sql` (Postgres SQL). Until Part J merges, also keep a SQLite fallback behind the same
  async module `lib/file-store.mjs` so the app runs either way; the module's API must be async.
- Endpoints: `POST /api/files` (streaming multipart or resumable chunked upload: `POST /api/uploads` →
  `PUT /api/uploads/:id?offset=` → `POST /api/uploads/:id/complete`) with progress, max size from
  `SHEETS_MAX_FILE_MB` (default 2048); `GET /api/files/:id` (stream, Range, correct Content-Type, inline vs
  `?download=1`), `GET /api/files/:id/thumb`, `DELETE` (soft, goes through Trash). Permission: anyone who can
  view the sheet can read; editors can add/remove. Never trust the client's MIME: sniff magic bytes.
- **Files column**: rename the `image` type to `files` in the UI ("Files"), keep reading old `image` cells.
  Cells hold file ids; show thumbnails (images, PDF first page, video poster) or type icons + count; drag &
  drop, paste, camera on phones, multi-select upload with progress; per-column allowed types and max size.
  Row attachments use the same storage. Migrate existing base64 attachments/images out of the state JSON
  into storage on startup (idempotent), leaving ids behind; the state must shrink accordingly.
- Thumbnails: images resized server-side without native deps if possible (e.g. `sharp` is native — prefer
  generating thumbs in the browser at upload time and uploading them alongside, or a pure-JS approach).

## Part L: the in-app file viewer + previews

- One viewer (`public/file-viewer.mjs` + css) used everywhere files appear (Files cells, row attachments,
  forms, comments): full-screen, monochrome chrome, file name + type + size + who/when, prev/next across the
  cell's or row's files (arrow keys), zoom/fit/rotate for images, download, open in new tab, copy link,
  details side panel, keyboard and screen-reader friendly, smooth on iPad.
- Renderers: images (zoom/pan, pinch on touch); **PDF via pdf.js rendered in the app** (page thumbnails rail,
  page n/N, zoom, search text); **Word/PowerPoint/Excel** rendered server-side to sanitized HTML (port AMP's
  `src/lib/preview` approach — docx via mammoth, pptx/xlsx via OOXML parsing — the owner wrote AMP; reuse is
  fine) shown in a sandboxed iframe with a strict CSP; Excel shows sheet tabs; **Markdown** rendered and
  sanitized; text/code with line numbers and wrapping toggle; CSV/TSV as a table; JSON pretty-printed and
  collapsible; video/audio with custom monochrome controls; anything else (ZIP, DWG, RVT…) a file card with
  icon, size and Download. Large files load progressively (Range requests); previews are cached server-side.
- Endpoint `GET /api/files/:id/preview` returns `{kind, html?|pages?|text?}` or streams; uses Part K's
  storage API (`lib/file-store.mjs`: `openRead(id, {start,end})`, `stat(id)`), not the DB directly.
- Until Part K merges, develop against a stub implementing that API over a local folder of sample files
  (generate samples: a multi-page PDF, docx, pptx, xlsx with 2 sheets, md, csv, json, mp4/webm, mp3, png,
  large jpg, zip).

## Shared API: lib/file-store.mjs (all async)

```
put({name, mime?, sheetId?, rowId?, columnId?, by}, readable) -> {id, name, mime, size, sha256, createdAt}
stat(id) -> {id, name, mime, size, sha256, createdBy, createdAt, sheetId, rowId, columnId, deletedAt} | null
openRead(id, {start?, end?}) -> Readable          // throws StoredFileMissingError
thumb(id) -> Readable | null;  setThumb(id, readable)
remove(id, {by}) -> void (soft);  restore(id);  purge(id)
list({sheetId?, rowId?, columnId?}) -> stat[]
cachePreview(id, key, buffer); cachedPreview(id, key) -> Buffer | null
```

## Merge order

K and L build against the async `lib/file-store.mjs` API. J ports every DB module (including K's) to
Postgres. The lead merges K, then L, then J (J resolves the DB-layer conflicts), and verifies in Docker.
