CREATE TABLE outbound_messages (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  account_id TEXT,
  provider_id TEXT,
  failure TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_outbound_folder
  ON outbound_messages((status = 'draft'), updated_at DESC, id DESC);
