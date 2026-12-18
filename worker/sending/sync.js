import { createCredentialCodec } from '../shared/credential-codec.js'
import { resendDomains } from './domain.js'
import { createResend, ResendError } from './providers/resend.js'

export function snapshot(remote) {
  return JSON.stringify(Object.fromEntries([...remote].map(([name, { id, status }]) => [name, { id, status }])))
}

// Ownership depends on every team. Serialize admin changes and scheduled reconciliation.
export async function exclusive(db, run) {
  const owner = crypto.randomUUID()
  const lock = await db
    .prepare(
      `INSERT INTO resend_sync_lock VALUES(1,?,unixepoch()+120)
    ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires=excluded.expires
    WHERE expires<unixepoch()`,
    )
    .bind(owner)
    .run()
  if (!lock.meta.changes) throw new ResendError('SYNC_BUSY', 409)
  try {
    return await run(AbortSignal.timeout(90000))
  } finally {
    await db.prepare('DELETE FROM resend_sync_lock WHERE owner=?').bind(owner).run()
  }
}

export function reconcile(db) {
  return [
    db.prepare(`DELETE FROM resend_bindings AS b WHERE paused=0
      AND EXISTS (SELECT 1 FROM resend_accounts a WHERE a.id=b.account_id AND a.enabled AND a.sync_error IS NULL)
      AND NOT EXISTS (SELECT 1 FROM resend_inventory i WHERE i.domain=b.domain AND i.account_id=b.account_id)
      AND NOT EXISTS (SELECT 1 FROM resend_accounts WHERE enabled AND sync_error IS NOT NULL)`),
    db.prepare(`INSERT OR IGNORE INTO resend_bindings(domain,account_id)
      SELECT i.domain,min(i.account_id) FROM resend_inventory i JOIN resend_accounts a ON a.id=i.account_id
      WHERE EXISTS (SELECT 1 FROM managed_domains d WHERE lower(d.domain)=i.domain AND d.zone_status='active')
      AND NOT EXISTS (SELECT 1 FROM resend_accounts WHERE enabled AND (sync_error IS NOT NULL OR synced_at IS NULL))
      GROUP BY i.domain HAVING count(*)=1 AND max(a.enabled)=1 AND max(i.status)='verified'`),
  ]
}

export function credentialRejected(error) {
  return error instanceof ResendError && error.code !== 'DNS_FAILED' && [401, 403].includes(error.status)
}

export function snapshotFailure(db, account, error) {
  const revoked = credentialRejected(error)
  const code = typeof error.code === 'string' ? error.code : 'UPSTREAM_ERROR'
  return db.prepare(
    `UPDATE resend_accounts SET sync_error=?, enabled=CASE WHEN ? THEN 0 ELSE enabled END,
      revision=coalesce(?,revision) WHERE id=? AND revision=?`,
  ).bind(code, Number(revoked), revoked ? crypto.randomUUID() : null, account.id, account.revision)
}

export async function collectSnapshots(env, signal, { exclude = '', only = null } = {}) {
  const db = env.DB
  const { results } = await db.prepare(
    'SELECT id,credential,revision FROM resend_accounts WHERE enabled=1 AND id<>? AND (? IS NULL OR id=?)',
  ).bind(exclude, only, only).all()
  const refreshed = new Map()
  if (!results.length) return { writes: [], refreshed }
  const codec = await createCredentialCodec(env.RESEND_ENCRYPTION_KEY)
  const writes = await Promise.all(results.map(async account => {
    try {
      const key = await codec.decode(JSON.parse(account.credential), account.id, 'resend')
      const remote = await resendDomains(createResend(key, fetch, signal))
      refreshed.set(account.id, remote)
      return db.prepare('UPDATE resend_accounts SET inventory=?,synced_at=?,sync_error=NULL WHERE id=? AND revision=?')
        .bind(snapshot(remote), new Date().toISOString(), account.id, account.revision)
    } catch (error) {
      return snapshotFailure(db, account, error)
    }
  }))
  return { writes, refreshed }
}

export async function syncTeams(env, signal, only = null) {
  const { writes, refreshed } = await collectSnapshots(env, signal, { only })
  if (writes.length) await env.DB.batch([...writes, ...reconcile(env.DB)])
  return refreshed
}
