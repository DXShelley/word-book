CREATE TABLE IF NOT EXISTS word_feature_groups (
  id INTEGER PRIMARY KEY,
  word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  group_key TEXT NOT NULL,
  group_version INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE(word_id, group_key)
);
CREATE INDEX IF NOT EXISTS idx_word_feature_groups_word ON word_feature_groups(word_id, deleted_at);
