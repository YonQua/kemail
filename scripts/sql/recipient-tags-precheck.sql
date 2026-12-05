PRAGMA table_xinfo(emails);
PRAGMA index_list(emails);

SELECT COUNT(*) AS starred_count FROM emails WHERE is_starred = 1;

SELECT rule.id, COUNT(email.id) AS newly_eligible
FROM mail_cleanup_rules AS rule
LEFT JOIN emails AS email ON email.is_starred = 1
  AND (rule.recipient <> '' OR rule.sender_contains <> '' OR rule.subject_contains <> '')
  AND (rule.recipient = '' OR email.recipient = rule.recipient)
  AND (rule.sender_contains = '' OR instr(lower(email.sender), lower(rule.sender_contains)) > 0)
  AND (rule.subject_contains = '' OR instr(lower(email.subject), lower(rule.subject_contains)) > 0)
WHERE rule.enabled = 1
GROUP BY rule.id
ORDER BY rule.id;
