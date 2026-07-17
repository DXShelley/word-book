CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY,
  sync_id TEXT UNIQUE,
  lemma TEXT NOT NULL,
  normalized TEXT NOT NULL UNIQUE,
  translation TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  phonetic_us TEXT,
  phonetic_uk TEXT,
  audio_us_url TEXT,
  audio_uk_url TEXT,
  example TEXT,
  source TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','learning','weak','mastered','ignored')),
  next_review_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS word_events (
  id INTEGER PRIMARY KEY,
  event_id TEXT UNIQUE,
  word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  source TEXT,
  metadata_json TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_word_time ON word_events(word_id, occurred_at);
CREATE TABLE IF NOT EXISTS sync_changes (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id TEXT NOT NULL UNIQUE,
  entity_type TEXT NOT NULL CHECK(entity_type IN ('word','event')),
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('upsert','delete')),
  payload_json TEXT,
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_changes_cursor ON sync_changes(cursor);
CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_access_tokens_hash ON access_tokens(token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_words_sync_id ON words(sync_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_event_id ON word_events(event_id);
