import { DuckError } from './upstream.js'

export async function createCredentialCodec(secret) {
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/i.test(secret)) throw new DuckError('PERSISTENCE_FAILED')
  const bytes = Uint8Array.from(secret.match(/../g), (byte) => parseInt(byte, 16))
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const encoder = new TextEncoder()
  return {
    async encode(value, address, field) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(address + ':' + field) }, key, encoder.encode(value))
      return { iv: Array.from(iv), data: Array.from(new Uint8Array(data)) }
    },
    async decode(value, address, field) {
      const data = await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: Uint8Array.from(value.iv), additionalData: encoder.encode(address + ':' + field),
      }, key, Uint8Array.from(value.data))
      return new TextDecoder().decode(data)
    },
  }
}

const OCCUPIED = "('pending','unknown','succeeded','unrecoverable')"
const ELIGIBLE = "a.enabled = 1 AND a.removed_at IS NULL AND a.token_status = 'valid' AND a.credential IS NOT NULL"
const COOLED = "(a.rate_limited_until IS NULL OR a.rate_limited_until <= " +
  "strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
const AVAILABLE = `${ELIGIBLE} AND ${COOLED}`
const OCCUPIED_TODAY = `(SELECT count(*) FROM duck_issuances i
  WHERE i.owner=a.address AND i.day=date('now') AND i.status IN ${OCCUPIED})`
const UNDER_LIMIT = `${OCCUPIED_TODAY} < a.daily_limit`
const CANDIDATES = `FROM duck_issue_accounts a WHERE ${AVAILABLE} AND ${UNDER_LIMIT}
  AND (? IS NULL OR a.address=?) AND a.address NOT IN (SELECT value FROM json_each(?))
  ORDER BY ${OCCUPIED_TODAY}, a.address LIMIT 1`
const CLAIM_CREDENTIAL = '(SELECT credential FROM duck_issue_accounts WHERE address=duck_issuances.owner) AS credential'
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"

export function createD1Store(db) {
  const prepare = (sql, ...args) => db.prepare(sql).bind(...args)
  const first = (sql, ...args) => prepare(sql, ...args).first()
  const all = async (sql, ...args) => (await prepare(sql, ...args).all()).results
  const account = address => first('SELECT * FROM duck_issue_accounts WHERE address = ?', address)
  const byId = id => first('SELECT * FROM duck_issuances WHERE id = ?', id)
  return {
    account, byId,
    byRequestId: key => first('SELECT * FROM duck_issuances WHERE request_id=?', key),
    readClaim: id => first(`SELECT *, ${CLAIM_CREDENTIAL} FROM duck_issuances WHERE id=?`, id),
    listAccounts: () => all(`SELECT address, token_status, checked_at, enabled, daily_limit, revision, removed_at, rate_limited_until,
      (${AVAILABLE}) AS eligible,
      (SELECT count(*) FROM duck_issuances i WHERE i.owner=a.address AND i.status IN ('pending','unknown')) AS review_count,
      (SELECT count(*) FROM duck_issuances i WHERE i.owner=a.address AND i.day=date('now') AND i.status='succeeded') AS issued_today,
      ${OCCUPIED_TODAY} AS occupied_today,
      (SELECT count(*) FROM duck_issuances i WHERE i.owner=a.address AND i.status IN ('succeeded','imported')) AS alias_count,
      (SELECT count(*) FROM duck_issuances i WHERE i.owner=a.address AND i.status != 'imported') AS generation_count
      FROM duck_issue_accounts a ORDER BY address`),
    save(address, old, credential, enabled, limit, restore) {
      if (!old) return first(`INSERT INTO duck_issue_accounts(address,credential,enabled,daily_limit,token_status,checked_at)
        SELECT ?,?,?,?,'valid',${NOW} WHERE NOT EXISTS (SELECT 1 FROM duck_issuances WHERE address=?)
        ON CONFLICT(address) DO NOTHING RETURNING *`, address, credential, enabled, limit, address)
      return first(`UPDATE duck_issue_accounts SET credential=coalesce(?,credential),
        enabled=?,daily_limit=?,token_status=CASE WHEN ? IS NULL THEN token_status ELSE 'valid' END,
        checked_at=CASE WHEN ? IS NULL THEN checked_at ELSE ${NOW} END,
        removed_at=NULL,revision=revision+1 WHERE address=? AND revision=? AND (removed_at IS NOT NULL)=? RETURNING *`,
      credential, enabled, limit, credential, credential, address, old.revision, Number(restore))
    },
    check(address, credential, valid) {
      return first(`UPDATE duck_issue_accounts SET token_status=?,checked_at=${NOW},revision=revision+1
        WHERE address=? AND credential=? AND removed_at IS NULL RETURNING *`, valid ? 'valid' : 'invalid', address, credential)
    },
    remove(address, revision) {
      return first(`UPDATE duck_issue_accounts SET credential=NULL, token_status='missing',checked_at=NULL,
        removed_at=${NOW},revision=revision+1 WHERE address=? AND revision=? AND enabled=0
        AND removed_at IS NULL AND NOT EXISTS (
          SELECT 1 FROM duck_issuances WHERE owner=? AND status IN ('pending','unknown')) RETURNING *`,address,revision,address)
    },
    async claim(selection, key) {
      const id = crypto.randomUUID()
      const [claimed, existing, eligible] = await db.batch([
        prepare(`INSERT INTO duck_issuances(id,owner,selection,request_id,day,status,created_at,updated_at)
          SELECT ?,a.address,?,?,date('now'),'pending',${NOW},${NOW} ${CANDIDATES}
          ON CONFLICT(request_id) DO NOTHING RETURNING *, ${CLAIM_CREDENTIAL}`,
        id, selection, key, selection, selection, '[]'),
        prepare('SELECT * FROM duck_issuances WHERE request_id=? AND id<>?',key,id),
        prepare(`SELECT max(NOT ${COOLED} AND ${UNDER_LIMIT}) AS cooling, count(*) AS eligible
          FROM duck_issue_accounts a WHERE ${ELIGIBLE} AND (? IS NULL OR a.address=?)`, selection, selection),
      ])
      return { claim: claimed.results[0], prior: existing.results[0], eligible: eligible.results[0]?.eligible > 0,
        cooling: eligible.results[0]?.cooling === 1 }
    },
    async afterRejection(claim, outcome, attempted, maySwitch, deadline) {
      const { code } = outcome
      const statements = []
      if (code === 'TOKEN_INVALID') {
        statements.push(prepare(`UPDATE duck_issue_accounts SET token_status='invalid',
          checked_at=${NOW},revision=revision+1 WHERE address=? AND credential=? AND token_status!='invalid'
          AND EXISTS (SELECT 1 FROM duck_issuances WHERE id=? AND owner=? AND status='pending')`,
        claim.owner, claim.credential, claim.id, claim.owner))
      } else {
        const until = outcome.dailyLimit ? "strftime('%Y-%m-%dT%H:%M:%fZ','now','start of day','+1 day')"
          : "strftime('%Y-%m-%dT%H:%M:%fZ','now','+60 seconds')"
        statements.push(prepare(`UPDATE duck_issue_accounts
          SET rate_limited_until=max(coalesce(rate_limited_until,''),${until}) WHERE address=?
          AND EXISTS (SELECT 1 FROM duck_issuances WHERE id=? AND owner=? AND status='pending')`,
        claim.owner, claim.id, claim.owner))
      }
      statements.push(prepare(`WITH next AS MATERIALIZED (SELECT candidate.address FROM (SELECT a.address ${CANDIDATES}) candidate
        WHERE ? AND ${NOW} < ?)
      UPDATE duck_issuances
      SET owner=coalesce((SELECT address FROM next),owner),
        day=CASE WHEN EXISTS (SELECT 1 FROM next) THEN date('now') ELSE day END,
        status=CASE WHEN EXISTS (SELECT 1 FROM next) THEN 'pending' ELSE 'failed' END,
        code=CASE WHEN EXISTS (SELECT 1 FROM next) THEN NULL
          WHEN ? AND EXISTS (SELECT 1 FROM duck_issue_accounts a
            WHERE ${ELIGIBLE} AND NOT ${COOLED} AND ${UNDER_LIMIT}) THEN 'UPSTREAM_RATE_LIMITED'
          ELSE ? END,
        updated_at=${NOW}
      WHERE id=? AND owner=? AND status='pending'
      RETURNING *, ${CLAIM_CREDENTIAL}`,
      null, null, JSON.stringify(attempted), Number(maySwitch), deadline, Number(maySwitch), code, claim.id, claim.owner))
      const results = await db.batch(statements)
      return results.at(-1).results[0]
    },
    finish(claim, outcome, previous) {
      if (outcome.kind !== 'issued') {
        const unknown = outcome.kind === 'unknown'
        return first(`UPDATE duck_issuances SET owner=?,day=?,status=?,code=?,updated_at=${NOW}
          WHERE id=? AND owner=? AND status='pending' RETURNING *`,
        previous?.owner ?? claim.owner, previous?.day ?? claim.day, unknown ? 'unknown' : 'failed',
        unknown ? 'RESULT_UNKNOWN' : previous?.code ?? outcome.code, claim.id, claim.owner)
      }
      const { address } = outcome
      return first(`WITH proposed AS MATERIALIZED (
        SELECT ? AS address WHERE NOT EXISTS (SELECT 1 FROM duck_issue_accounts WHERE address=?)
        AND NOT EXISTS (SELECT 1 FROM duck_issuances WHERE address=?)
      )
      UPDATE duck_issuances SET address=(SELECT address FROM proposed),
        status=CASE WHEN EXISTS (SELECT 1 FROM proposed) THEN 'succeeded' ELSE 'unknown' END,
        code=CASE WHEN EXISTS (SELECT 1 FROM proposed) THEN NULL ELSE 'RESULT_UNKNOWN' END,
        updated_at=${NOW} WHERE id=? AND owner=? AND status='pending' RETURNING *`,
      address, address, address, claim.id, claim.owner)
    },
    settle(id, expected, status, { address = null, code = null, evidence = null } = {}) {
      return first(`UPDATE duck_issuances SET status=?,address=?,code=?,evidence_ref=?,updated_at=${NOW}
        WHERE id=? AND status=? AND (? IS NULL OR (
          NOT EXISTS (SELECT 1 FROM duck_issue_accounts WHERE address=?)
          AND NOT EXISTS (SELECT 1 FROM duck_issuances WHERE address=?))) RETURNING *`,
      status, address, code, evidence, id, expected, address, address, address)
    },
    history({ owner, day, time, id, view, status, query, cutoff }) {
      const conditions = []
      const params = []
      function where(sql, ...values) {
        conditions.push(sql)
        params.push(...values)
      }
      if (owner) where('owner=?', owner)
      if (day) where("coalesce(day,substr(created_at,1,10))=?", day)
      if (time) where('(created_at,id)<(?,?)', time, id)
      if (view === 'aliases') where("status IN ('succeeded','imported')")
      if (view === 'log') where("status != 'imported'")
      if (view === 'review') where("status IN ('pending','unknown')")
      if (status === 'unknown') where("(status='unknown' OR (status='pending' AND created_at<=?))", cutoff)
      else if (status === 'pending') where("status='pending' AND created_at>?", cutoff)
      else if (status) where('status=?', status)
      if (query) where('(instr(address,?) OR instr(owner,?) OR instr(lower(id),?))', query, query, query)
      const filter = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
      return all(`SELECT * FROM duck_issuances ${filter} ORDER BY created_at DESC,id DESC LIMIT 51`, ...params)
    },
  }
}
