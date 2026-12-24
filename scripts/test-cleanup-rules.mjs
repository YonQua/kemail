import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { updateMessageReadState } from '../worker/messages/store.js'
import { executeCleanupRule as executeStoredRule } from '../worker/governance/executor.js'

import { schema, wrapD1 } from './test-d1.mjs'
async function executeCleanupRule(env, rule, options) {
  const { id } = await env.DB.prepare(`INSERT INTO mail_cleanup_rules
    (name,recipient,sender_contains,subject_contains,created_at,updated_at)
    VALUES (?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id`)
    .bind(rule.name, rule.recipient || '', rule.sender_contains || '', rule.subject_contains || '').first()
  return executeStoredRule(env, { ...rule, id }, options)
}

function sqliteEnv(db, beforeBatch) {
  return { DB: wrapD1(db, beforeBatch) }
}

for (const matchCount of [0, 100, 101, 200, 251]) {
  for (const batchSize of [undefined, 1000, 37, 0]) {
    test(`cleanup ${matchCount} matches with batchSize=${batchSize}`, async () => {
      const db = new DatabaseSync(':memory:')
      try {
        db.exec(schema)
        const insert = db.prepare('INSERT INTO emails(id,recipient,sender,subject,received_at) VALUES (?, ?, ?, ?, ?)')
        const subject = 'Try Grok Bot free for 3 days'
        for (let id = 1; id <= matchCount; id++) {
          insert.run(id, 'test@example.com', 'GrokBot', subject, '2026-09-17')
        }
        const protectedRows = [
          ['other@example.com', 'GrokBot', subject],
          ['test@example.com', 'Other', subject],
          ['test@example.com', 'GrokBot', 'Other subject'],
        ]
        protectedRows.forEach(([recipient, sender, title], index) => {
          insert.run(matchCount + index + 1, recipient, sender, title, '2026-09-17')
        })
        const env = sqliteEnv(db)
        const result = await executeCleanupRule(env, {
          name: 'GrokBot',
          recipient: 'test@example.com',
          sender_contains: 'GrokBot',
          subject_contains: subject,
        }, { batchSize })
        assert.equal(result.match_count, matchCount)
        assert.equal(result.deleted_count, matchCount)
        assert.equal(result.error, '')
        assert.deepEqual(
          db.prepare('SELECT id FROM emails ORDER BY id').all().map((row) => row.id),
          protectedRows.map((_, index) => matchCount + index + 1)
        )
      } finally {
        db.close()
      }
    })
  }
}

for (const field of ['sender', 'subject']) {
  for (const literal of ['%', '_', String.fromCharCode(92)]) {
    test(`cleanup treats ${field} ${literal} literally`, async () => {
      const db = new DatabaseSync(':memory:')
      try {
        db.exec(schema)
        const insert = db.prepare("INSERT INTO emails(id,sender,subject,received_at,recipient) VALUES (?, ?, ?, ?, 'test@example.org')")
        insert.run(1, `a${literal}b`, `a${literal}b`, '2026-09-17')
        insert.run(2, 'axb', 'axb', '2026-09-17')
        const result = await executeCleanupRule(sqliteEnv(db), {
          name: 'literal', [`${field}_contains`]: literal,
        })
        assert.equal(result.deleted_count, 1)
        assert.deepEqual(db.prepare('SELECT id FROM emails').all().map(row => row.id), [2])
      } finally { db.close() }
    })
  }
}

test('cleanup counts only rows it actually deleted', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(schema)
    db.exec("INSERT INTO emails(id,subject,received_at,recipient) VALUES (1,'match','2026-09-17','a'),(2,'match','2026-09-17','b')")
    const env = sqliteEnv(db, () => db.exec('DELETE FROM emails WHERE id = 1'))
    const result = await executeCleanupRule(env, { name: 'count', subject_contains: 'match' })
    assert.equal(result.match_count, 2)
    assert.equal(result.deleted_count, 1)
  } finally { db.close() }
})

test('updateMessageReadState accepts 100 IDs within D1 limits', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE emails (id INTEGER PRIMARY KEY, is_read INTEGER DEFAULT 0)')
    const ids = Array.from({ length: 100 }, (_, i) => i + 1)
    const insert = db.prepare('INSERT INTO emails (id) VALUES (?)')
    for (const id of ids) insert.run(id)
    const env = sqliteEnv(db)
    const readTotal = db.prepare('SELECT SUM(is_read) AS total FROM emails')
    for (const value of [true, false]) {
      assert.equal((await updateMessageReadState(env, ids, value)).meta.changes, 100)
      assert.equal(readTotal.get().total, value ? 100 : 0)
    }
  } finally { db.close() }
})

test('audit failure rolls back only the failed batch', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(schema)
    db.exec(`INSERT INTO emails(recipient,subject,received_at) VALUES ('a','match','1'),('b','match','2');
      CREATE TRIGGER stop_second BEFORE INSERT ON mail_daily_metrics
      WHEN EXISTS(SELECT 1 FROM mail_daily_metrics)
      BEGIN SELECT RAISE(ABORT,'test'); END;`)
    const result = await executeCleanupRule(sqliteEnv(db), { name: 'batch', subject_contains: 'match' }, { batchSize: 1 })
    assert.equal(result.deleted_count, 1)
    assert.equal(db.prepare('SELECT status FROM mail_cleanup_runs').get().status, 'partial')
    for (const table of ['emails','mail_deletion_events']) assert.equal(db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 1)
  } finally { db.close() }
})
