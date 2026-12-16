import { handleDuckIssue } from '../duck/http.js'
import { parseJsonPayload } from '../http/request-input.js'
import { jsonResponse } from '../http/response.js'
import { logError } from '../shared/logging.js'
import {
  DomainServiceError,
  batchUpdateDomainPolicy,
  issueMailbox,
  syncDomainPool,
  updateSingleDomainPolicy,
} from './service.js'
import {
  ManagedDomainSyncGuardError,
  listIssuableDomains,
  listManagedDomains,
} from './store.js'

function isManagedDomainsTableMissing(error) {
  return String(error?.message || '').includes('no such table: managed_domains')
}

function isCloudflareTokenMissing(error) {
  return String(error?.message || '') === 'CLOUDFLARE_API_TOKEN is not configured'
}

function handleDomainError(error, logLabel, fallbackMessage) {
  if (error instanceof DomainServiceError) {
    return jsonResponse({ ok: false, error: error.message }, error.status)
  }
  if (error instanceof ManagedDomainSyncGuardError) {
    return jsonResponse({ ok: false, error: error.message }, 409)
  }
  if (isManagedDomainsTableMissing(error)) {
    return jsonResponse({ ok: false, error: 'managed_domains 表不存在，请先执行 D1 迁移' }, 503)
  }
  if (isCloudflareTokenMissing(error)) {
    return jsonResponse({ ok: false, error: 'CLOUDFLARE_API_TOKEN 未配置' }, 503)
  }
  logError(logLabel, error)
  return jsonResponse({ ok: false, error: fallbackMessage }, 500)
}

async function readMailboxOptions(request) {
  try {
    const body = await request.text()
    return body === '' ? {} : JSON.parse(body)
  } catch {
    return null
  }
}

export async function handleManagedDomainsRequest({ env }) {
  try {
    const domains = await listManagedDomains(env)
    return jsonResponse({ ok: true, domains })
  } catch (error) {
    return handleDomainError(error, 'Managed domains query failed', 'Internal error')
  }
}

export async function handleManagedDomainSyncRequest({ env }) {
  try {
    const result = await syncDomainPool(env)
    return jsonResponse({ ok: true, ...result })
  } catch (error) {
    return handleDomainError(error, 'Managed domains sync failed', 'Sync failed')
  }
}

export async function handleManagedDomainPolicyRequest({ request, env, params }) {
  const payload = await parseJsonPayload(request, 'Managed domain policy')
  if (payload == null) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  try {
    const domain = await updateSingleDomainPolicy(env, params.zoneId, payload)
    return jsonResponse({ ok: true, domain })
  } catch (error) {
    return handleDomainError(error, 'Managed domain policy update failed', 'Internal error')
  }
}

export async function handleManagedDomainBatchPolicyRequest({ request, env }) {
  const payload = await parseJsonPayload(request, 'Managed domain batch policy')
  if (payload == null) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  try {
    const result = await batchUpdateDomainPolicy(env, payload)
    return jsonResponse({ ok: true, ...result })
  } catch (error) {
    return handleDomainError(error, 'Managed domain batch policy update failed', 'Internal error')
  }
}

export async function handleIssuableDomainsRequest({ env }) {
  try {
    return jsonResponse({ ok: true, domains: await listIssuableDomains(env) })
  } catch (error) {
    return handleDomainError(error, 'Issuable domains query failed', 'Internal error')
  }
}

export async function handleMailboxCreateRequest({ request, env, role }) {
  const options = await readMailboxOptions(request)
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  const domains = Array.isArray(options.domain) ? options.domain : [options.domain]
  if (domains.some(domain => typeof domain === 'string' && domain.trim().toLowerCase() === 'duck.com')) {
    return handleDuckIssue({ request, env, role, input: options })
  }
  try {
    const mailbox = await issueMailbox(env, options)
    return jsonResponse({ ok: true, mailbox })
  } catch (error) {
    return handleDomainError(error, 'Managed address generation failed', 'Internal error')
  }
}
