-- v0.15 Part K: file metadata (bytes live in lib/storage: FILES_DIR or Azure Blob). Postgres.
-- Mirrors initFilesSchema() in lib/file-store.mjs (the SQLite fallback until Part J's runner applies this).
-- deleted_by and the thumbnail type are kept in meta (meta.deletedBy, meta.thumbMime); meta.previews lists
-- cached preview objects (deleted with the file); meta.legacy marks files moved out of the old state JSON.
CREATE TABLE IF NOT EXISTS files (
  id             uuid PRIMARY KEY,
  name           text NOT NULL,
  mime           text NOT NULL,
  size           bigint NOT NULL CHECK (size >= 0),
  sha256         text NOT NULL,
  storage_key    text NOT NULL,
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  sheet_id       text,
  row_id         text,
  column_id      text,
  deleted_at     timestamptz,
  preview_status text,
  thumb_key      text,
  meta           jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS files_sheet ON files (sheet_id, row_id);
CREATE INDEX IF NOT EXISTS files_sha ON files (sha256);
CREATE INDEX IF NOT EXISTS files_deleted ON files (deleted_at) WHERE deleted_at IS NOT NULL;

-- Resumable uploads in progress (POST /api/uploads … /complete). Bytes are staged on local disk.
CREATE TABLE IF NOT EXISTS uploads (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  size        bigint NOT NULL CHECK (size >= 0),
  sheet_id    text,
  row_id      text,
  column_id   text,
  created_by  text,
  owner       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS uploads_updated ON uploads (updated_at);
