import { canConsume } from '../http/auth.js'
import { parseJsonPayload } from '../http/request-input.js'
import { summarizeRecipients } from '../messages/store.js'
import { jsonResponse } from '../http/response.js'
import { createCredentialCodec, createD1Store } from './store.js'
import { createDuckService } from './service.js'
import { createUpstream, DuckError } from './upstream.js'

export const DUCK_ADMIN_ROUTES = [
  ['list-accounts', 'listAccounts', true],
  ['save-account', 'saveAccount'],
  ['check-token', 'checkToken'],
  ['remove-account', 'removeAccount'],
  ['issue-alias', 'issueAlias'],
  ['list-history', 'listHistory', true],
  ['get-operation', 'getOperation', true],
  ['reconcile-operation', 'reconcileOperation'],
  ['get-alias-status', 'getAliasStatus'],
  ['set-alias-active', 'setAliasActive'],
]

const codes = {
  INVALID_INPUT: 400, ACCOUNT_NOT_FOUND: 404, ALIAS_NOT_FOUND: 404, TOKEN_INVALID: 409,
  OPERATION_CONFLICT: 409, NO_ELIGIBLE_ACCOUNT: 409,
  DAILY_LIMIT_REACHED: 429, UPSTREAM_RATE_LIMITED: 429, UPSTREAM_ERROR: 502,
  RESULT_UNKNOWN: 504, PERSISTENCE_FAILED: 500,
}

export function duckError(error, publicIssue = false) {
  let code = error instanceof DuckError ? error.code : 'PERSISTENCE_FAILED'
  if (!Object.hasOwn(codes, code)) code = 'PERSISTENCE_FAILED'
  if (publicIssue && ['TOKEN_INVALID', 'ACCOUNT_NOT_FOUND'].includes(code)) code = 'NO_ELIGIBLE_ACCOUNT'
  const op = error instanceof DuckError && error.operation
  return jsonResponse({
    ok: false, code, error: code,
    ...(op?.operation_id ? { operation_id: op.operation_id, status: op.status } : {}),
  }, codes[code])
}

function service(env) {
  let credentialCodec
  return createDuckService({
    store: createD1Store(env.DB),
    loadCodec: () => credentialCodec ??= createCredentialCodec(env.DUCK_ENCRYPTION_KEY),
    upstream: createUpstream(),
    summarize: addresses => summarizeRecipients(env, addresses),
  })
}

export function duckAdminHandler(action) {
  return async ({ request, env }) => {
    const input = await parseJsonPayload(request, 'Duck administration')
    if (!input) return duckError(new DuckError('INVALID_INPUT'))
    try { return jsonResponse(await service(env)(action, input)) } catch (error) { return duckError(error) }
  }
}

export async function handleDuckIssue({ request, env, role, input }) {
  if (!canConsume(role)) return jsonResponse({ ok: false, error: 'Forbidden' }, 403)
  if (Array.isArray(input.domain) || Object.keys(input).length !== 1 ||
      (request.headers.has('Idempotency-Key') && !request.headers.get('Idempotency-Key').trim())) {
    return duckError(new DuckError('INVALID_INPUT'))
  }
  try {
    const result = await service(env)('issueAlias', { request_id: request.headers.get('Idempotency-Key') })
    return jsonResponse({ ok: true, mailbox: result.mailbox })
  } catch (error) {
    return duckError(error, true)
  }
}
