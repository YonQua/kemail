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
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof enabled !== 'boolean' ||
      Object.keys(input).some(k => !['id', 'revision', 'name', 'enabled', 'key'].includes(k))) {
    return fail('INVALID_INPUT')
  }
  const remote = await resendDomains(client)
  const { writes: updates } = await collectSnapshots(env, signal, { exclude: accountId })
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

  const [saved] = await db.batch([write, ...updates, ...reconcile(db)])
  return saved.meta.changes ? jsonResponse({ ok: true }) : fail('STALE_ACCOUNT', 409)
}
