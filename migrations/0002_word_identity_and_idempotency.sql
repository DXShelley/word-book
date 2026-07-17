UPDATE words SET normalized = language || ':' || normalized;
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
