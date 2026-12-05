ALTER TABLE emails ADD COLUMN recipient_key TEXT GENERATED ALWAYS AS (
  lower(coalesce(nullif(trim(original_recipient), ''), trim(recipient)))
) VIRTUAL;
ALTER TABLE emails ADD COLUMN recipient_domain TEXT GENERATED ALWAYS AS (
  CASE WHEN instr(recipient_key, '@') > 1 THEN nullif(substr(recipient_key, instr(recipient_key, '@') + 1), '') END
) VIRTUAL;
CREATE INDEX idx_email_recipient_key ON emails(recipient_key, received_at DESC, id DESC);
CREATE INDEX idx_email_recipient_domain ON emails(recipient_domain, received_at DESC, id DESC);
CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
);
CREATE TABLE recipient_tags (
  recipient_key TEXT NOT NULL,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (recipient_key, tag_id)
) WITHOUT ROWID;
CREATE INDEX idx_recipient_tags_tag ON recipient_tags(tag_id, recipient_key);
