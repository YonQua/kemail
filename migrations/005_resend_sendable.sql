-- Only for installations with the JOIN version of the view from 004.
DROP VIEW resend_sendable;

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
