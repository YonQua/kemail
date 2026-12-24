-- Empty D1 databases only.
CREATE TABLE emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient TEXT NOT NULL,
  sender TEXT NOT NULL DEFAULT '',
  original_sender TEXT,
  original_recipient TEXT,
  subject TEXT NOT NULL DEFAULT '',
  preview_text TEXT NOT NULL DEFAULT '',
  text_body TEXT NOT NULL DEFAULT '',
  html_body TEXT NOT NULL DEFAULT '',
  raw_source TEXT NOT NULL DEFAULT '',
  headers_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  artifacts_json TEXT NOT NULL DEFAULT '{"codes":[]}',
  source_available INTEGER NOT NULL DEFAULT 0,
  source_truncated INTEGER NOT NULL DEFAULT 0,
  parse_status TEXT NOT NULL DEFAULT 'parsed',
  received_at TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  recipient_key TEXT GENERATED ALWAYS AS (
    lower(coalesce(nullif(trim(original_recipient), ''), trim(recipient)))
  ) VIRTUAL,
  recipient_domain TEXT GENERATED ALWAYS AS (
    CASE WHEN instr(recipient_key, '@') > 1 THEN nullif(substr(recipient_key, instr(recipient_key, '@') + 1), '') END
  ) VIRTUAL
);

CREATE INDEX idx_recipient_received_at ON emails (recipient, received_at DESC, id DESC);

CREATE INDEX idx_original_sender_received_at
ON emails (original_sender, received_at DESC, id DESC) WHERE original_sender IS NOT NULL;
CREATE INDEX idx_original_recipient_received_at
ON emails (original_recipient, received_at DESC, id DESC) WHERE original_recipient IS NOT NULL;
CREATE INDEX idx_received_at ON emails (received_at);
CREATE INDEX idx_is_read ON emails (is_read);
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

CREATE TABLE managed_domains (
  zone_id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  zone_status TEXT,
  issuable_enabled INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  sync_error TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_daily_metrics (
  day TEXT PRIMARY KEY,
  received_total INTEGER NOT NULL DEFAULT 0,
  deleted_total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_sender_daily_metrics (
  day TEXT NOT NULL,
  sender TEXT NOT NULL,
  received_total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, sender)
);

CREATE TABLE mail_governance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_enabled INTEGER NOT NULL DEFAULT 1,
  retention_days INTEGER NOT NULL DEFAULT 3,
  retention_last_run_at TEXT NOT NULL DEFAULT '',
  retention_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  retention_last_error TEXT NOT NULL DEFAULT '',
  rules_last_run_at TEXT NOT NULL DEFAULT '',
  rules_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  rules_last_rule_count INTEGER NOT NULL DEFAULT 0,
  rules_last_error TEXT NOT NULL DEFAULT '',
  scheduled_last_run_at TEXT NOT NULL DEFAULT '',
  scheduled_last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_cleanup_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  recipient TEXT NOT NULL DEFAULT '',
  sender_contains TEXT NOT NULL DEFAULT '',
  subject_contains TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  last_run_at TEXT NOT NULL DEFAULT '',
  last_match_count INTEGER NOT NULL DEFAULT 0,
  last_deleted_count INTEGER NOT NULL DEFAULT 0,
  total_deleted_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE duck_issue_accounts (
  address TEXT PRIMARY KEY,
  credential TEXT,
  token_status TEXT NOT NULL CHECK (token_status IN ('missing','unchecked','valid','invalid')),
  checked_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  daily_limit INTEGER NOT NULL DEFAULT 30 CHECK (daily_limit >= 0),
  revision INTEGER NOT NULL DEFAULT 1,
  removed_at TEXT,
  rate_limited_until TEXT
);

CREATE TABLE duck_issuances (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES duck_issue_accounts(address),
  selection TEXT,
  request_id TEXT UNIQUE,
  day TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','unknown','unrecoverable','imported')),
  address TEXT UNIQUE,
  code TEXT,
  evidence_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX duck_issuances_quota ON duck_issuances(owner,day,status);
CREATE INDEX duck_issuances_history ON duck_issuances(owner,created_at DESC,id DESC);
CREATE INDEX duck_issuances_recent ON duck_issuances(created_at DESC,id DESC);
CREATE INDEX duck_issuances_review ON duck_issuances(created_at DESC,id DESC) WHERE status IN ('pending','unknown');
CREATE INDEX duck_issuances_owner_status ON duck_issuances(owner,status);

CREATE TABLE resend_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  credential TEXT NOT NULL,
  key_suffix TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  revision TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  inventory TEXT NOT NULL DEFAULT '{}',
  synced_at TEXT,
  sync_error TEXT
);

CREATE TABLE resend_bindings (
  domain TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  account_id TEXT NOT NULL REFERENCES resend_accounts(id) ON DELETE CASCADE,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1))
);

CREATE INDEX idx_resend_account ON resend_bindings(account_id);

CREATE TABLE outbound_messages (
  id TEXT PRIMARY KEY NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_id TEXT,
  status TEXT NOT NULL,
  account_id TEXT,
  provider_id TEXT,
  failure TEXT,
  updated_at TEXT NOT NULL,
  html_body TEXT
);

CREATE INDEX idx_outbound_time
  ON outbound_messages(updated_at DESC, id DESC);

CREATE TABLE resend_sync_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE VIEW resend_inventory AS
SELECT a.id AS account_id, lower(j.key) AS domain,
       json_extract(j.value, '$.status') AS status
FROM resend_accounts a, json_each(a.inventory) j;

CREATE VIEW resend_sendable AS
SELECT b.domain, b.account_id
FROM resend_bindings b
JOIN resend_accounts a ON a.id = b.account_id
JOIN resend_inventory i ON i.account_id = b.account_id AND i.domain = b.domain
WHERE a.enabled = 1 AND b.paused = 0 AND i.status = 'verified'
  AND EXISTS (
    SELECT 1 FROM managed_domains d
    WHERE lower(d.domain) = b.domain AND d.zone_status = 'active'
  );

CREATE TABLE mail_cleanup_runs (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL, source TEXT NOT NULL,
  actor_role TEXT NOT NULL, rule_id INTEGER, rule_name TEXT, retention_days INTEGER,
  started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
  match_count INTEGER, deleted_count INTEGER NOT NULL DEFAULT 0, error TEXT
);
CREATE INDEX idx_runs_time ON mail_cleanup_runs(started_at, id);
CREATE INDEX idx_runs_group ON mail_cleanup_runs(group_id);

CREATE INDEX idx_runs_running ON mail_cleanup_runs(started_at) WHERE status='running';

CREATE TABLE mail_deletion_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, message_id INTEGER NOT NULL UNIQUE,
  sender TEXT, recipient TEXT, received_at TEXT NOT NULL, deleted_at TEXT NOT NULL,
  source TEXT NOT NULL, actor_role TEXT NOT NULL, run_id TEXT, rule_id INTEGER,
  batch_id TEXT NOT NULL
);
CREATE INDEX idx_events_time ON mail_deletion_events(deleted_at, id);
CREATE INDEX idx_events_source ON mail_deletion_events(source, deleted_at);
CREATE INDEX idx_events_rule_time ON mail_deletion_events(rule_id, deleted_at) WHERE rule_id IS NOT NULL;
CREATE INDEX idx_events_run_time ON mail_deletion_events(run_id, deleted_at) WHERE run_id IS NOT NULL;
CREATE INDEX idx_events_batch ON mail_deletion_events(batch_id);
CREATE TABLE mail_audit_start (id INTEGER PRIMARY KEY CHECK(id=1), started_at TEXT NOT NULL);
INSERT INTO mail_audit_start VALUES(1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
