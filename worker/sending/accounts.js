import { logError } from '../shared/logging.js'
import { credentialRejected, snapshotFailure, reconcile, snapshot, collectSnapshots, syncTeams } from './sync.js'
import { FREE_DOMAIN_LIMIT, configureDomain, resendDomains } from './domain.js'
import { jsonResponse } from '../http/response.js'
import { createCredentialCodec } from '../shared/credential-codec.js'
import { createResend, ResendError } from './providers/resend.js'

export const fail = (code, status = 400) => jsonResponse({ ok: false, error: code, code }, status)

async function activeDomains(db) {
  const { results } = await db
    .prepare("SELECT lower(domain) AS domain FROM managed_domains WHERE zone_status = 'active' ORDER BY domain")
    .all()
  return results.map((row) => row.domain)
}

const rejectedPrefix = 'resend:public-domain:'

async function rejectedDomains(cache) {
  const names = new Set()
  let cursor
  do {
    const page = await cache.list({ prefix: rejectedPrefix, cursor })
    for (const key of page.keys) names.add(key.name.slice(rejectedPrefix.length))
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
  return names
}

export async function list(env, includeRejected) {
  const db = env.DB
  const domains = await activeDomains(db)
  const { results } = await db
    .prepare(
      `
    SELECT id, name, key_suffix, enabled, revision, checked_at, inventory,synced_at,sync_error,
      (SELECT json_group_array(domain) FROM resend_bindings WHERE account_id=a.id) AS owned,
      (SELECT json_group_array(domain) FROM resend_bindings WHERE account_id=a.id AND paused) AS paused,
      (SELECT json_group_array(domain) FROM resend_sendable WHERE account_id = a.id) AS domains
    FROM resend_accounts a ORDER BY name`,
    )
    .all()
  const rejected = includeRejected ? await rejectedDomains(env.CACHE) : null
  return jsonResponse({
    ok: true,
    limit: FREE_DOMAIN_LIMIT,
    domains,
    unsupported: rejected ? domains.filter((domain) => rejected.has(domain)) : undefined,
    accounts: results.map((row) => ({
      ...row,
      inventory: JSON.parse(row.inventory),
      owned: JSON.parse(row.owned),
      paused: JSON.parse(row.paused),
      enabled: Boolean(row.enabled),
      domains: JSON.parse(row.domains),
    })),
  })
}

export async function setDomainPaused({ DB }, { id, revision, domain, paused, key }) {
  if (!id || typeof id !== 'string' || typeof revision !== 'string' ||
      !domain || typeof domain !== 'string' || typeof paused !== 'boolean' || key !== undefined) {
    return fail('INVALID_INPUT')
  }
  const account = await DB.prepare('SELECT 1 FROM resend_accounts WHERE id=? AND revision=?')
    .bind(id, revision).first()
  if (!account) return fail('STALE_ACCOUNT', 409)
  const result = await DB.prepare('UPDATE resend_bindings SET paused=? WHERE account_id=? AND domain=?')
    .bind(Number(paused), id, domain).run()
  return result.meta.changes ? jsonResponse({ ok: true }) : fail('DOMAIN_BOUND', 409)
}

export async function withAccount(env, input, signal, run) {
  const db = env.DB
  const { id, revision, key } = input
  if (
    (id !== undefined && (typeof id !== 'string' || !id || typeof revision !== 'string')) ||
    (key !== undefined && (typeof key !== 'string' || !/^re_\S{12,256}$/.test(key))) ||
    (!id && !key)
  )
    return fail('INVALID_INPUT')

  const accountId = id ?? crypto.randomUUID()
  const previous =
    id &&
    (await db
      .prepare('SELECT credential FROM resend_accounts WHERE id=? AND revision=?')
      .bind(id, revision)
      .first())
  if (id && !previous) return fail('STALE_ACCOUNT', 409)
  if (!/^[a-f0-9]{64}$/i.test(env.RESEND_ENCRYPTION_KEY ?? '')) return fail('KEY_NOT_CONFIGURED', 503)
  const codec = await createCredentialCodec(env.RESEND_ENCRYPTION_KEY)
  const token = key ?? (await codec.decode(JSON.parse(previous.credential), accountId, 'resend'))
  const client = createResend(token, fetch, signal)
  try {
    return await run({ env, input, signal, accountId, previous, codec, token, client })
  } catch (error) {
    // A rejected replacement must never invalidate the currently stored key.
    if (!key && credentialRejected(error)) {
      await snapshotFailure(db, input, error).run()
    }
    throw error
  }
}

export async function readInventory({ client }) {
  const remote = await resendDomains(client)
  return jsonResponse({
    ok: true,
    records: Object.fromEntries(Array.from(remote, ([name, info]) => [name, info.status])),
  })
}

export async function domainOperation({ env, input, client, signal }) {
  const db = env.DB
  let remote
  const { domain, id, action } = input
  if (typeof domain !== 'string' || !domain) return fail('INVALID_INPUT')
  if (action === 'configure') {
    remote = (await syncTeams(env, signal)).get(id)
    const blocked = await db
      .prepare(
        `SELECT 1 FROM resend_accounts WHERE (id=? AND enabled=0)
      OR (enabled AND sync_error IS NOT NULL)`,
      )
      .bind(id)
      .first()
    if (!remote || blocked) return fail('SYNC_INCOMPLETE', 409)
    const other = await db
      .prepare('SELECT 1 FROM resend_inventory WHERE domain=? AND account_id<>?')
      .bind(domain, id)
      .first()
    if (other) return fail('DOMAIN_BOUND', 409)
  }
  const zone = await db
    .prepare(
      `SELECT zone_id, account_id FROM managed_domains m
    LEFT JOIN resend_bindings b ON b.domain=lower(m.domain)
    WHERE lower(m.domain)=? AND zone_status='active'`,
    )
    .bind(domain)
    .first()
  if (!zone?.zone_id) return fail('DOMAIN_INACTIVE')
  if (zone.account_id && zone.account_id !== id) return fail('DOMAIN_BOUND', 409)
  const marker = rejectedPrefix + domain
  const apply = action === 'configure'
  if (!apply) remote = await resendDomains(client)
  if (apply && !remote.has(domain) && (await env.CACHE.get(marker))) return fail('PUBLIC_DOMAIN', 422)
  try {
    const result = await configureDomain(env, client, domain, zone.zone_id, apply, remote, signal)
    return jsonResponse({ ok: true, ...result })
  } catch (error) {
    if (error instanceof ResendError && error.code === 'PUBLIC_DOMAIN' && error.stage === 'create') {
      await env.CACHE.put(marker, '1')
    }
    throw error
  } finally {
    // Registration can succeed even when DNS setup fails.
    if (apply && !signal.aborted) {
      await syncTeams(env, signal, id).catch(error => logError('Resend refresh failed', error))
    }
  }
}

export async function saveAccount({ env, input, signal, accountId, previous, codec, token, client }) {
  const db = env.DB
  const { id, revision, name, enabled, key } = input
  const legacy = input.domains !== undefined
  const domains = Array.isArray(input.domains)
    ? input.domains.map((d) => (typeof d === 'string' ? d.toLowerCase() : d))
    : legacy
      ? null
      : []
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    typeof enabled !== 'boolean' ||
    !Array.isArray(domains) ||
    !domains.every((d) => typeof d === 'string') ||
    new Set(domains).size !== domains.length
  )
    return fail('INVALID_INPUT')
  const local = new Set(legacy ? await activeDomains(db) : [])
  if (domains.some(d => !local.has(d))) return fail('DOMAIN_INACTIVE')
  const remote = await resendDomains(client)
  if (domains.some((d) => remote.get(d)?.status === 'sending_disabled')) return fail('SENDING_DISABLED', 409)
  if (domains.some((d) => remote.get(d)?.status !== 'verified')) return fail('DOMAIN_NOT_VERIFIED', 409)
  const { writes: updates, refreshed } = await collectSnapshots(env, signal, { exclude: accountId })
  if (legacy && updates.length !== refreshed.size) {
    await db.batch(updates)
    return fail('SYNC_INCOMPLETE', 409)
  }
  if (legacy && !enabled) {
    // Disabled accounts cannot acquire new bindings during reconciliation.
    const { results } = await db.prepare('SELECT domain FROM resend_bindings WHERE account_id=?').bind(accountId).all()
    const existing = new Set(results.map(row => row.domain))
    for (const domain of local) {
      if (remote.get(domain)?.status === 'verified' && !existing.has(domain)) return fail('SYNC_INCOMPLETE', 409)
    }
  }
  if (domains.length) {
    // Fresh inventories supersede persisted rows only for successful reads.
    const { results } = await db.prepare(`
      SELECT d.value AS domain, b.account_id AS owner, i.account_id AS team
      FROM json_each(?) d
      LEFT JOIN resend_bindings b ON b.domain=d.value
      LEFT JOIN resend_inventory i ON i.domain=d.value AND i.account_id<>?
    `).bind(JSON.stringify(domains), accountId).all()
    const registered = new Set()
    for (const inventory of refreshed.values()) {
      for (const domain of inventory.keys()) registered.add(domain)
    }
    for (const { domain, owner, team } of results) {
      if (owner === accountId) continue
      if (owner || registered.has(domain) || (team && !refreshed.has(team))) return fail('DOMAIN_BOUND', 409)
    }
  }
  const credential = key ? JSON.stringify(await codec.encode(token, accountId, 'resend')) : previous.credential
  const next = crypto.randomUUID()
  const checkedAt = new Date().toISOString()
  const fields = [
    name.trim(),
    credential,
    token.slice(-4),
    Number(enabled),
    next,
    checkedAt,
    snapshot(remote),
    checkedAt,
    accountId,
  ]
  const write = id
    ? db
        .prepare(
          'UPDATE resend_accounts SET name=?,credential=?,key_suffix=?,enabled=?,revision=?,checked_at=?,inventory=?,synced_at=?,sync_error=NULL WHERE id=? AND revision=?',
        )
        .bind(...fields, revision)
    : db
        .prepare(
          'INSERT INTO resend_accounts(name,credential,key_suffix,enabled,revision,checked_at,inventory,synced_at,id) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .bind(...fields)

  const writes = [write, ...updates, ...reconcile(db)]
  if (legacy) {
    const chosen = JSON.stringify(domains)
    writes.push(
      db
        .prepare(
          `UPDATE resend_bindings SET paused=domain NOT IN (SELECT value FROM json_each(?))
      WHERE account_id=? AND EXISTS (SELECT 1 FROM resend_accounts WHERE id=? AND revision=?)`,
        )
        .bind(chosen, accountId, accountId, next),
    )
  }
  const [saved] = await db.batch(writes)
  return saved.meta.changes ? jsonResponse({ ok: true }) : fail('STALE_ACCOUNT', 409)
}
