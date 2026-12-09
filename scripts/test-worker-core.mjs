import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { handleFetch } from '../worker/http/entry.js'
import { checkRateLimit } from '../worker/http/auth.js'
import { receiveMail } from '../worker/mail/receive.js'
import { InboxPush, openInboxSocket } from '../worker/messages/inbox-push.js'
import { executeCleanupRule, executeRetentionCleanup } from '../worker/governance/executor.js'
import { readHistoricalTrend } from '../worker/analysis/store.js'

const KEYS = {
  read: 'test-read-key-1',
  consume: 'test-consume-key-2',
  admin: 'test-admin-key-3',
}

function createSqliteDb({ includeEmails = true, includeDomains = true, includeMetrics = false } = {}) {
  const db = new DatabaseSync(':memory:')
  if (includeEmails) {
    db.exec(`
      CREATE TABLE emails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recipient TEXT NOT NULL,
        sender TEXT NOT NULL,
        original_sender TEXT,
        original_recipient TEXT,
        subject TEXT NOT NULL DEFAULT '',
        preview_text TEXT NOT NULL DEFAULT '',
        text_body TEXT NOT NULL DEFAULT '',
        html_body TEXT NOT NULL DEFAULT '',
        raw_source TEXT NOT NULL DEFAULT '',
        headers_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        artifacts_json TEXT NOT NULL DEFAULT '{"codes":[],"links":[]}',
        source_available INTEGER NOT NULL DEFAULT 1,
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
      CREATE TABLE tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE
      );
      CREATE TABLE recipient_tags (
        recipient_key TEXT NOT NULL,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (recipient_key, tag_id)
      ) WITHOUT ROWID;
    `)
  }
  if (includeDomains) {
    db.exec(`
      CREATE TABLE managed_domains (
        zone_id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        zone_status TEXT NOT NULL,
        issuable_enabled INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT DEFAULT '',
        sync_error TEXT DEFAULT '',
        note TEXT DEFAULT '',
        created_at TEXT DEFAULT '',
        updated_at TEXT DEFAULT ''
      );
    `)
  }
  if (includeMetrics) {
    db.exec(`
      CREATE TABLE mail_daily_metrics (
        day TEXT PRIMARY KEY,
        received_total INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE mail_sender_daily_metrics (
        day TEXT NOT NULL,
        sender TEXT NOT NULL,
        received_total INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (day, sender)
      );
    `)
  }
  return db
}

function wrapD1(db) {
  return {
    prepare(sql) {
      const execute = (params) => {
        const statement = db.prepare(sql)
        return {
          async first() { return statement.get(...params) ?? null },
          async all() { return { results: statement.all(...params) } },
          async run() { return { meta: { changes: statement.run(...params).changes } } },
        }
      }
      return { bind: (...params) => execute(params), ...execute([]) }
    },
  }
}

function createEnv({ db, kvInit = {}, pushStub = null, assetsHtml = '<html></html>', overrides = {} } = {}) {
  const kv = new Map(Object.entries(kvInit))
  const env = {
    READ_API_KEY: KEYS.read,
    CONSUME_API_KEY: KEYS.consume,
    ADMIN_API_KEY: KEYS.admin,
    DB: db ? wrapD1(db) : null,
    CACHE: {
      async get(key) { return kv.get(key) ?? null },
      async put(key, value) { kv.set(key, value) },
    },
    ASSETS: {
      async fetch() {
        return new Response(assetsHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      },
    },
    ...overrides,
  }
  if (pushStub) {
    env.INBOX_PUSH = { getByName: () => pushStub }
  }
  return env
}

function makeRequest(path, { method = 'GET', token = '', headers = {}, body } = {}) {
  const reqHeaders = new Headers(headers)
  if (token) reqHeaders.set('Authorization', `Bearer ${token}`)
  reqHeaders.set('CF-Connecting-IP', '198.51.100.10')
  const init = { method, headers: reqHeaders }
  if (body !== undefined) init.body = body
  return new Request(`https://mail.example${path}`, init)
}

function seedDomains(db) {
  const insert = db.prepare(
    'INSERT INTO managed_domains (zone_id, domain, zone_status, issuable_enabled) VALUES (?, ?, ?, ?)'
  )
  insert.run('z1', 'zeta.test', 'active', 1)
  insert.run('z2', 'alpha.test', 'active', 1)
  insert.run('z3', 'disabled.test', 'active', 0)
  insert.run('z4', 'pending.test', 'pending', 1)
}

function seedEmail(db, overrides = {}) {
  const row = {
    recipient: 'user@alpha.test',
    sender: 'noreply@service.test',
    original_sender: null,
    original_recipient: null,
    subject: 'Your code is 482910',
    preview_text: 'Your code is 482910',
    text_body: 'Your verification code is 482910.',
    html_body: '<p>Your verification code is <b>482910</b>.</p>',
    raw_source: 'From: noreply@service.test\r\nSubject: Your code is 482910\r\n\r\n482910',
    headers_json: '[]',
    attachments_json: '[]',
    artifacts_json: JSON.stringify({ codes: ['482910'], links: [] }),
    source_available: 1,
    source_truncated: 0,
    parse_status: 'parsed',
    received_at: '2026-12-09T10:00:00.000Z',
    is_read: 0,
    ...overrides,
  }
  db.prepare(`
    INSERT INTO emails (
      recipient, sender, original_sender, original_recipient, subject,
      preview_text, text_body, html_body, raw_source, headers_json,
      attachments_json, artifacts_json, source_available, source_truncated,
      parse_status, received_at, is_read
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.recipient, row.sender, row.original_sender, row.original_recipient, row.subject,
    row.preview_text, row.text_body, row.html_body, row.raw_source, row.headers_json,
    row.attachments_json, row.artifacts_json, row.source_available, row.source_truncated,
    row.parse_status, row.received_at, row.is_read
  )
}

// --- 1. Routing, Auth Matrix, Rate Limit, Static CSP ---

test('public version, OPTIONS, 404 and 405 Allow headers', async () => {
  const db = createSqliteDb()
  try {
    const env = createEnv({ db })

    const versionRes = await handleFetch(makeRequest('/api/version'), env)
    assert.equal(versionRes.status, 200)
    const versionBody = await versionRes.json()
    assert.equal(versionBody.ok, true)
    assert.ok(versionBody.version)

    const methodErr = await handleFetch(makeRequest('/api/version', { method: 'POST' }), env)
    assert.equal(methodErr.status, 405)
    assert.equal(methodErr.headers.get('Allow'), 'GET')

    const optionsRes = await handleFetch(makeRequest('/api/mailboxes', { method: 'OPTIONS' }), env)
    assert.equal(optionsRes.status, 204)

    const notFoundRes = await handleFetch(makeRequest('/api/non-existent'), env)
    assert.equal(notFoundRes.status, 404)
  } finally {
    db.close()
  }
})

test('auth matrix enforces CORE, READ, ADMIN roles, duplicate-key rejection, and 429 Retry-After', async () => {
  const db = createSqliteDb()
  try {
    seedDomains(db)
    const env = createEnv({ db })

    // CORE endpoint: anonymous/bad/duplicate key -> 401; all 3 roles -> 200
    assert.equal((await handleFetch(makeRequest('/api/domains'), env)).status, 401)
    assert.equal((await handleFetch(makeRequest('/api/domains', { token: 'wrong' }), env)).status, 401)
    for (const token of [KEYS.read, KEYS.consume, KEYS.admin]) {
      assert.equal((await handleFetch(makeRequest('/api/domains', { token }), env)).status, 200)
    }

    const dupEnv = createEnv({ db, overrides: { READ_API_KEY: 'dup', ADMIN_API_KEY: 'dup' } })
    assert.equal((await handleFetch(makeRequest('/api/domains', { token: 'dup' }), dupEnv)).status, 401)

    // READ endpoint: anonymous -> 401, CONSUME -> 403, READ & ADMIN -> 200
    assert.equal((await handleFetch(makeRequest('/api/admin/tags'), env)).status, 401)
    assert.equal((await handleFetch(makeRequest('/api/admin/tags', { token: KEYS.consume }), env)).status, 403)
    assert.equal((await handleFetch(makeRequest('/api/admin/tags', { token: KEYS.read }), env)).status, 200)
    assert.equal((await handleFetch(makeRequest('/api/admin/tags', { token: KEYS.admin }), env)).status, 200)

    // ADMIN endpoint: READ & CONSUME -> 403 Admin access required, ADMIN -> 200
    for (const token of [KEYS.read, KEYS.consume]) {
      const res = await handleFetch(makeRequest('/api/admin/domains', { token }), env)
      assert.equal(res.status, 403)
      assert.equal((await res.json()).error, 'Admin access required')
    }
    assert.equal((await handleFetch(makeRequest('/api/admin/domains', { token: KEYS.admin }), env)).status, 200)

    // Unauthorized rate limit -> 429 + Retry-After
    const limitedEnv = createEnv({
      db,
      kvInit: { 'ratelimit:unauthorized:198.51.100.10': '9999' },
    })
    const limitedRes = await handleFetch(makeRequest('/api/domains'), limitedEnv)
    assert.equal(limitedRes.status, 429)
    assert.equal(limitedRes.headers.get('Retry-After'), '60')
  } finally {
    db.close()
  }
})

test('static management entries inject same-origin wss CSP only when INBOX_PUSH is bound', async () => {
  const pushStub = { async fetch() { return new Response(null, { status: 204 }) } }
  const envWithPush = createEnv({ pushStub })
  const envWithoutPush = createEnv()

  for (const entryPath of ['/', '/index.html', '/manage']) {
    const withRes = await handleFetch(makeRequest(entryPath), envWithPush)
    assert.equal(withRes.status, 200)
    assert.match(withRes.headers.get('Content-Security-Policy'), /connect-src 'self' wss:\/\/mail\.example/)

    const withoutRes = await handleFetch(makeRequest(entryPath), envWithoutPush)
    assert.equal(withoutRes.status, 200)
    assert.doesNotMatch(withoutRes.headers.get('Content-Security-Policy'), /wss:/)
  }
})

// --- 2. Domains & Mailbox Issuance ---

test('GET /api/domains returns only active issuable domains sorted ascending', async () => {
  const db = createSqliteDb()
  try {
    seedDomains(db)
    const res = await handleFetch(makeRequest('/api/domains', { token: KEYS.read }), createEnv({ db }))
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, domains: ['alpha.test', 'zeta.test'] })
  } finally {
    db.close()
  }
})

test('POST /api/mailboxes handles empty body, custom options, validation errors, 409, and 503', async () => {
  const db = createSqliteDb()
  try {
    seedDomains(db)
    const env = createEnv({ db })

    // Empty body without Content-Type -> random issuance
    const randomRes = await handleFetch(makeRequest('/api/mailboxes', { method: 'POST', token: KEYS.read }), env)
    assert.equal(randomRes.status, 200)
    const randomBody = await randomRes.json()
    assert.equal(randomBody.ok, true)
    assert.match(randomBody.mailbox.local_part, /^oc[0-9a-f]{10}$/)
    assert.ok(['alpha.test', 'zeta.test'].includes(randomBody.mailbox.domain))

    // Custom local_part + domain with whitespace and mixed case
    const customRes = await handleFetch(makeRequest('/api/mailboxes', {
      method: 'POST',
      token: KEYS.consume,
      body: JSON.stringify({ local_part: '  Build-42.Ok+1  ', domain: '  ALPHA.TEST  ' }),
    }), env)
    assert.equal(customRes.status, 200)
    const customBody = await customRes.json()
    assert.equal(customBody.mailbox.address, 'build-42.ok+1@alpha.test')

    // Validation errors
    const badCases = [
      ['   ', 'Invalid request body'],
      ['[]', 'Invalid request body'],
      [JSON.stringify({ local_part: 'a'.repeat(65) }), 'Invalid local_part'],
      [JSON.stringify({ local_part: 'a..b' }), 'Invalid local_part'],
      [JSON.stringify({ local_part: null }), 'Invalid local_part'],
      [JSON.stringify({ domain: 'a@alpha.test' }), 'Invalid domain'],
      [JSON.stringify({ local_part: null, domain: 'bad domain' }), 'Invalid local_part'],
    ]
    for (const [body, expectedError] of badCases) {
      const res = await handleFetch(makeRequest('/api/mailboxes', { method: 'POST', token: KEYS.read, body }), env)
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error, expectedError)
    }

    // Domain not issuable -> 409
    const notIssuableRes = await handleFetch(makeRequest('/api/mailboxes', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({ domain: 'disabled.test' }),
    }), env)
    assert.equal(notIssuableRes.status, 409)
    assert.equal((await notIssuableRes.json()).error, 'Domain is not issuable')

    // Missing table -> 503
    const noTableDb = createSqliteDb({ includeDomains: false })
    try {
      const missingRes = await handleFetch(makeRequest('/api/mailboxes', {
        method: 'POST',
        token: KEYS.read,
      }), createEnv({ db: noTableDb }))
      assert.equal(missingRes.status, 503)
    } finally {
      noTableDb.close()
    }
  } finally {
    db.close()
  }
})

// --- 3. Message Consumption (POST /api/messages/next) ---

test('POST /api/messages/next enforces role permissions, effects, Duck filters, and validation', async () => {
  const db = createSqliteDb()
  try {
    seedEmail(db, {
      recipient: 'relay@alpha.test',
      sender: 'sender_at_origin.test_alias@duck.com',
      original_sender: 'sender@origin.test',
      original_recipient: 'alias@duck.com',
      subject: 'Duck forwarded',
      received_at: '2026-12-09T10:01:00.000Z',
    })
    const env = createEnv({ db })

    // Validation: missing selector & non-boolean flags
    const missingSel = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({}),
    }), env)
    assert.equal(missingSel.status, 400)

    const badBool = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({ address: 'relay@alpha.test', unread_only: 'yes' }),
    }), env)
    assert.equal(badBool.status, 400)

    // Role boundaries: READ cannot mark_read; CONSUME cannot include_source
    assert.equal((await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({ address: 'relay@alpha.test', effect: 'mark_read' }),
    }), env)).status, 403)

    assert.equal((await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.consume,
      body: JSON.stringify({ address: 'relay@alpha.test', include_source: true }),
    }), env)).status, 403)

    // READ + effect=none with Duck original_recipient filter
    const peekRes = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({ original_recipient: 'alias@duck.com', effect: 'none' }),
    }), env)
    assert.equal(peekRes.status, 200)
    const peekBody = await peekRes.json()
    assert.equal(peekBody.message.subject, 'Duck forwarded')
    assert.equal(peekBody.message.content.source, '')

    // CONSUME + effect=mark_read marks message read; subsequent unread_only=true returns null
    const markRes = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.consume,
      body: JSON.stringify({ original_sender: 'sender@origin.test', effect: 'mark_read' }),
    }), env)
    assert.equal(markRes.status, 200)
    assert.equal((await markRes.json()).message.is_read, true)

    const emptyUnread = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.read,
      body: JSON.stringify({ address: 'relay@alpha.test' }),
    }), env)
    assert.deepEqual(await emptyUnread.json(), { ok: true, message: null })

    // ADMIN + unread_only=false + include_source=true + effect=delete
    const delRes = await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.admin,
      body: JSON.stringify({
        address: 'relay@alpha.test',
        unread_only: false,
        include_source: true,
        effect: 'delete',
      }),
    }), env)
    assert.equal(delRes.status, 200)
    const delBody = await delRes.json()
    assert.match(delBody.message.content.source, /From: noreply@service\.test/)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM emails').get().count, 0)
  } finally {
    db.close()
  }
})

// --- 4. Inbound Email & InboxPush Ticket / Handshake / DO ---

test('receiveMail stores parsed message, extracts code & Duck addresses, and notifies InboxPush without ctx', async () => {
  const db = createSqliteDb({ includeMetrics: true })
  try {
    let notifyCalls = 0
    const pushStub = {
      async fetch(url, init) {
        if (String(url).endsWith('/notify') && init?.method === 'POST') {
          notifyCalls += 1
          return new Response(null, { status: 204 })
        }
        return new Response(null, { status: 404 })
      },
    }
    const env = createEnv({ db, pushStub })
    const rawMime = [
      'From: Security <noreply_at_github.com_myalias@duck.com>',
      'To: myalias@duck.com',
      'Subject: Verify login',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Your verification code is 739104.',
    ].join('\r\n')
    const rawBytes = new TextEncoder().encode(rawMime)
    const rawStream = new ReadableStream({
      start(controller) {
        controller.enqueue(rawBytes)
        controller.close()
      },
    })

    await receiveMail({
      to: 'inbox@alpha.test',
      from: 'noreply_at_github.com_myalias@duck.com',
      headers: new Headers({
        subject: 'Verify login',
        from: 'Security <noreply_at_github.com_myalias@duck.com>',
        'duck-original-from': 'noreply@github.com',
        'duck-original-to': 'myalias@duck.com',
      }),
      raw: rawStream,
    }, env)

    const stored = db.prepare('SELECT * FROM emails').get()
    assert.ok(stored)
    assert.equal(stored.recipient, 'inbox@alpha.test')
    assert.equal(stored.subject, 'Verify login')
    assert.equal(stored.parse_status, 'parsed')
    assert.equal(stored.original_sender, 'noreply@github.com')
    assert.equal(stored.original_recipient, 'myalias@duck.com')
    assert.deepEqual(JSON.parse(stored.artifacts_json).codes, ['739104'])
    assert.equal(notifyCalls, 1)
  } finally {
    db.close()
  }
})

test('InboxPush ticket issuance, WebSocket upgrade auth via route metadata, and 503 fallback', async () => {
  const db = createSqliteDb()
  try {
    // Without INBOX_PUSH binding -> 503 inbox_push_disabled
    const disabledEnv = createEnv({ db })
    const disabledTicket = await handleFetch(makeRequest('/api/admin/inbox/push-ticket', {
      method: 'POST',
      token: KEYS.read,
    }), disabledEnv)
    assert.equal(disabledTicket.status, 503)
    assert.equal((await disabledTicket.json()).code, 'inbox_push_disabled')

    const disabledSocket = openInboxSocket(disabledEnv)
    assert.equal(disabledSocket.status, 503)
    assert.equal((await disabledSocket.json()).code, 'inbox_push_disabled')

    // With INBOX_PUSH binding -> ticket + valid upgrade accepted; invalid origin/signature rejected with 401
    let connectCalls = 0
    const pushStub = {
      async fetch(url) {
        if (String(url).endsWith('/connect')) {
          connectCalls += 1
          return new Response('connected', { status: 200 })
        }
        return new Response(null, { status: 404 })
      },
    }
    const env = createEnv({ db, pushStub })

    const ticketRes = await handleFetch(makeRequest('/api/admin/inbox/push-ticket', {
      method: 'POST',
      token: KEYS.read,
    }), env)
    assert.equal(ticketRes.status, 200)
    const { ticket } = await ticketRes.json()
    assert.match(ticket, /^ticket\.read\.\d{13}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/)

    // Valid upgrade
    const okUpgrade = await handleFetch(makeRequest('/api/admin/inbox/push', {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://mail.example',
        'Sec-WebSocket-Protocol': `kemail.inbox.v1, ${ticket}`,
      },
    }), env)
    assert.equal(okUpgrade.status, 200)
    assert.equal(connectCalls, 1)

    // Cross-origin rejected
    const badOrigin = await handleFetch(makeRequest('/api/admin/inbox/push', {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://evil.example',
        'Sec-WebSocket-Protocol': `kemail.inbox.v1, ${ticket}`,
      },
    }), env)
    assert.equal(badOrigin.status, 401)

    // Tampered signature rejected
    const tampered = ticket.slice(0, -1) + (ticket.endsWith('0') ? '1' : '0')
    const badSig = await handleFetch(makeRequest('/api/admin/inbox/push', {
      headers: {
        Upgrade: 'websocket',
        Origin: 'https://mail.example',
        'Sec-WebSocket-Protocol': `kemail.inbox.v1, ${tampered}`,
      },
    }), env)
    assert.equal(badSig.status, 401)
  } finally {
    db.close()
  }
})

test('InboxPush DO notifies active sockets, prunes expired sockets, and sanitizes close codes', async () => {
  const origPair = globalThis.WebSocketRequestResponsePair
  globalThis.WebSocketRequestResponsePair = class {
    constructor(req, res) {
      this.request = req
      this.response = res
    }
  }
  try {
    const sent = []
    const closed = []
    const activeSocket = {
      readyState: 1,
      deserializeAttachment: () => Date.now() + 60000,
      send(msg) { sent.push(msg) },
      close(code) { closed.push(['active', code]) },
    }
    const expiredSocket = {
      readyState: 1,
      deserializeAttachment: () => Date.now() - 1000,
      send() { throw new Error('expired socket should not receive messages') },
      close(code) { closed.push(['expired', code]) },
    }
    const fakeState = {
      setWebSocketAutoResponse() {},
      getWebSockets: () => [activeSocket, expiredSocket],
      acceptWebSocket() {},
    }

    const hub = new InboxPush(fakeState)
    const notifyRes = hub.fetch(new Request('https://inbox.internal/notify', { method: 'POST' }))
    assert.equal(notifyRes.status, 204)
    assert.deepEqual(sent, ['mail.arrived'])
    assert.deepEqual(closed, [['expired', 1000]])

    // Invalid close code 1005/1006 falls back to 1000; unknown client message closes with 1008
    hub.webSocketClose(activeSocket, 1006)
    hub.webSocketMessage(activeSocket)
    assert.deepEqual(closed.slice(1), [['active', 1000], ['active', 1008]])
  } finally {
    globalThis.WebSocketRequestResponsePair = origPair
  }
})

// --- 5. Daily Deleted Metrics & Governance Regression ---

test('daily deleted metrics record single delete, batch delete, next(delete), retention, and rule cleanup', async () => {
  const db = createSqliteDb({ includeMetrics: true })
  try {
    db.exec('ALTER TABLE mail_daily_metrics ADD COLUMN deleted_total INTEGER NOT NULL DEFAULT 0')
    db.exec(`
      CREATE TABLE mail_governance_settings (
        id INTEGER PRIMARY KEY,
        retention_enabled INTEGER NOT NULL DEFAULT 1,
        retention_days INTEGER NOT NULL DEFAULT 3,
        retention_last_run_at TEXT DEFAULT '',
        retention_last_deleted_count INTEGER DEFAULT 0,
        retention_last_error TEXT DEFAULT '',
        rules_last_run_at TEXT DEFAULT '',
        rules_last_deleted_count INTEGER DEFAULT 0,
        rules_last_rule_count INTEGER DEFAULT 0,
        rules_last_error TEXT DEFAULT '',
        scheduled_last_run_at TEXT DEFAULT '',
        scheduled_last_error TEXT DEFAULT '',
        created_at TEXT DEFAULT '',
        updated_at TEXT DEFAULT ''
      );
      INSERT INTO mail_governance_settings (id, retention_enabled, retention_days) VALUES (1, 1, 3);
    `)
    const todayIso = new Date().toISOString()
    const todayDay = todayIso.slice(0, 10)
    const oldIso = '2020-01-01T00:00:00.000Z'

    seedEmail(db, { recipient: 'a@alpha.test', subject: 'single', received_at: todayIso })
    seedEmail(db, { recipient: 'b@alpha.test', subject: 'batch1', received_at: todayIso })
    seedEmail(db, { recipient: 'c@alpha.test', subject: 'batch2', received_at: todayIso })
    seedEmail(db, { recipient: 'd@alpha.test', subject: 'nextdel', received_at: todayIso })
    seedEmail(db, { recipient: 'e@alpha.test', subject: 'expired', received_at: oldIso })
    seedEmail(db, { recipient: 'f@alpha.test', subject: 'promo-rule', received_at: todayIso })

    const env = createEnv({ db })

    // 1) Single delete (+1)
    assert.equal((await handleFetch(makeRequest('/api/admin/messages/1', { method: 'DELETE', token: KEYS.admin }), env)).status, 200)
    // 2) Batch delete (+2)
    assert.equal((await handleFetch(makeRequest('/api/admin/messages/delete', {
      method: 'POST',
      token: KEYS.admin,
      body: JSON.stringify({ ids: [2, 3] }),
    }), env)).status, 200)
    // 3) next(delete) (+1)
    assert.equal((await handleFetch(makeRequest('/api/messages/next', {
      method: 'POST',
      token: KEYS.consume,
      body: JSON.stringify({ address: 'd@alpha.test', effect: 'delete' }),
    }), env)).status, 200)
    // 4) Retention cleanup (+1)
    const retentionRes = await executeRetentionCleanup(env, { triggeredAt: todayIso })
    assert.equal(retentionRes.deleted_count, 1)
    // 5) Rule cleanup (+1)
    const ruleRes = await executeCleanupRule(env, { name: 'promo', subject_contains: 'promo-rule' }, {
      triggeredAt: todayIso,
      persistRuleStatus: false,
    })
    assert.equal(ruleRes.deleted_count, 1)

    const summaryRes = await handleFetch(makeRequest('/api/analysis/summary', { token: KEYS.read }), env)
    assert.equal(summaryRes.status, 200)
    const { summary } = await summaryRes.json()
    assert.equal(summary.todayDeleted, 6)
    assert.equal(summary.totalDeleted, 6)

    const trend = await readHistoricalTrend(env, { startDay: todayDay, todayDay, days: 1 })
    assert.equal(trend[0].deleted, 6)
  } finally {
    db.close()
  }
})

test('executeCleanupRule early-returns cleanly when rule has no matcher', async () => {
  const db = createSqliteDb({ includeMetrics: true })
  try {
    const result = await executeCleanupRule(createEnv({ db }), { id: 1, name: 'empty' }, {
      persistRuleStatus: false,
    })
    assert.equal(result.skipped, true)
    assert.equal(result.deleted_count, 0)
    assert.equal(result.error, 'Rule has no matcher')
  } finally {
    db.close()
  }
})

// --- 6. Entry Error Boundary, Strict JSON Object Parsing & Bounded Memory Rate Limit ---

test('entry error boundary catches unhandled route exceptions and returns standard JSON 500', async () => {
  const db = createSqliteDb({ includeEmails: false })
  try {
    const res = await handleFetch(makeRequest('/api/admin/tags', { token: KEYS.read }), createEnv({ db }))
    assert.equal(res.status, 500)
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.deepEqual(await res.json(), { ok: false, error: 'Internal error' })
  } finally {
    db.close()
  }
})

test('parseJsonPayload rejects non-object JSON payloads with 400 Invalid request body', async () => {
  const db = createSqliteDb()
  try {
    const env = createEnv({ db })
    for (const rawBody of ['[]', '123', '"hello"', 'null']) {
      const res = await handleFetch(makeRequest('/api/messages/next', {
        method: 'POST',
        token: KEYS.read,
        body: rawBody,
      }), env)
      assert.equal(res.status, 400)
      assert.deepEqual(await res.json(), { ok: false, error: 'Invalid request body' })
    }
  } finally {
    db.close()
  }
})

test('memory rate limit enforces capacity cap and still blocks repeated callers', async () => {
  const env = { DB: {} }
  const policy = { scope: 'test-cap', limit: 2, windowSeconds: 60, storage: 'memory', maxEntries: 3 }
  for (let i = 0; i < 5; i += 1) {
    const req = new Request('https://mail.example/api/domains', {
      headers: { 'CF-Connecting-IP': `198.51.100.${i + 1}` },
    })
    assert.equal(await checkRateLimit(req, env, { ...policy, token: `tok-${i}` }), true)
  }
  const repeatReq = new Request('https://mail.example/api/domains', {
    headers: { 'CF-Connecting-IP': '198.51.100.99' },
  })
  assert.equal(await checkRateLimit(repeatReq, env, { ...policy, token: 'tok-repeat' }), true)
  assert.equal(await checkRateLimit(repeatReq, env, { ...policy, token: 'tok-repeat' }), true)
  assert.equal(await checkRateLimit(repeatReq, env, { ...policy, token: 'tok-repeat' }), false)
})
