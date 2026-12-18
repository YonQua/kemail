ALTER TABLE resend_accounts ADD COLUMN inventory TEXT NOT NULL DEFAULT '{}';
ALTER TABLE resend_accounts ADD COLUMN synced_at TEXT;
ALTER TABLE resend_accounts ADD COLUMN sync_error TEXT;
ALTER TABLE resend_bindings ADD COLUMN paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1));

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
JOIN managed_domains d ON lower(d.domain) = b.domain
WHERE a.enabled = 1 AND b.paused = 0
  AND i.status = 'verified' AND d.zone_status = 'active';
