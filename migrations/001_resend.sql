CREATE TABLE resend_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  credential TEXT NOT NULL,
  key_suffix TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  revision TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE TABLE resend_bindings (
  domain TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  account_id TEXT NOT NULL REFERENCES resend_accounts(id) ON DELETE CASCADE
);

CREATE INDEX idx_resend_account ON resend_bindings(account_id);
