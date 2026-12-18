import { exclusive, syncTeams } from './sync.js'
import { list, withAccount, domainOperation, readInventory, saveAccount, setDomainPaused, fail } from './accounts.js'
import { ResendError } from './providers/resend.js'
import { jsonResponse } from '../http/response.js'

export async function resendAccounts({ request, env }) {
  try {
    if (request.method === 'GET')
      return await list(env, new URL(request.url).searchParams.get('includeRejected') === '1')
    const input = await request.json().catch(() => null)
    if (!input || typeof input !== 'object') return fail('INVALID_INPUT')
    if (typeof input.domain === 'string') input.domain = input.domain.trim().toLowerCase()
    if (request.method === 'POST' && input.action === 'inventory')
      return await withAccount(env, input, undefined, readInventory)
    if (request.method === 'POST' && input.action === 'status')
      return await withAccount(env, input, undefined, domainOperation)
    return await exclusive(env.DB, async (signal) => {
      if (request.method === 'POST' && input.action === 'sync') {
        await syncTeams(env, signal)
        return list(env, true)
      }
      if (request.method === 'POST' && input.action === 'disable') {
        if (
          typeof input.id !== 'string' ||
          typeof input.revision !== 'string' ||
          Object.keys(input).some((k) => !['action', 'id', 'revision'].includes(k))
        )
          return fail('INVALID_INPUT')
        const result = await env.DB.prepare(
          'UPDATE resend_accounts SET enabled=0, revision=? WHERE id=? AND revision=?',
        )
          .bind(crypto.randomUUID(), input.id, input.revision)
          .run()
        return result.meta.changes ? jsonResponse({ ok: true }) : fail('STALE_ACCOUNT', 409)
      }
      if (request.method === 'DELETE') {
        if (typeof input.id !== 'string' || typeof input.revision !== 'string') return fail('INVALID_INPUT')
        const result = await env.DB.prepare('DELETE FROM resend_accounts WHERE id=? AND revision=?')
          .bind(input.id, input.revision)
          .run()
        return result.meta.changes ? jsonResponse({ ok: true }) : fail('STALE_ACCOUNT', 409)
      }
      if (input.action === 'pause') return setDomainPaused(env, input)
      if (input.action === 'configure') {
        if (!input.id || input.key !== undefined) return fail('SAVE_KEY_FIRST', 409)
        return withAccount(env, input, signal, domainOperation)
      }
      if (input.action !== undefined) return fail('INVALID_INPUT')
      return withAccount(env, input, signal, saveAccount)
    })
  } catch (error) {
    if (error instanceof ResendError) {
      const status = [409, 429].includes(error.status) ? error.status : 502
      return jsonResponse(
        {
          ok: false,
          code: error.code,
          error: error.code,
          stage: error.stage,
          upstreamMessage: error.upstreamMessage,
          upstreamStatus: error.stage ? error.status : undefined,
        },
        status,
      )
    }
    if (/UNIQUE constraint failed: resend_bindings/.test(error.message)) return fail('DOMAIN_BOUND', 409)
    if (/UNIQUE constraint failed: resend_accounts.name/.test(error.message)) return fail('NAME_TAKEN', 409)
    if (/no such table|no such column|no column named/.test(error.message)) return fail('MIGRATION_REQUIRED', 503)
    return fail('PERSISTENCE_FAILED', 500)
  }
}
