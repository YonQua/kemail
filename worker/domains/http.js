import { parseJsonPayload } from '../http/request-input.js'
import { listCloudflareZones } from './cloudflare.js'
import {
  ManagedDomainSyncGuardError,
  listIssuableDomains,
  listManagedDomains,
  selectManagedDomainByZoneId,
  selectManagedDomainsByZoneIds,
  syncManagedDomains,
  updateManagedDomainPolicy,
  updateManagedDomainsIssuable,
} from './store.js'
import { jsonResponse } from '../http/response.js'
import { normalizeText } from '../shared/text.js'
import { logError } from '../shared/logging.js'

const MAX_BATCH_DOMAIN_ZONE_IDS = 200
const MAILBOX_LOCAL_PART_PATTERN = /^[A-Za-z0-9_+\-]+(?:\.[A-Za-z0-9_+\-]+)*$/

function isManagedDomainsTableMissing(error) {
  return String(error?.message || '').includes('no such table: managed_domains')
}

function missingManagedDomainsTableResponse() {
  return jsonResponse({ ok: false, error: 'managed_domains 表不存在，请先执行 D1 迁移' }, 503)
}

function isCloudflareTokenMissing(error) {
  return String(error?.message || '') === 'CLOUDFLARE_API_TOKEN is not configured'
}

function parseIssuableEnabled(value) {
  if (value === 1 || value === '1' || value === true) return 1
  if (value === 0 || value === '0' || value === false) return 0
  return null
}

function randomIndex(maxExclusive) {
  const values = new Uint32Array(1)
  crypto.getRandomValues(values)
  return values[0] % maxExclusive
}

function generateLocalPart() {
  const bytes = new Uint8Array(5)
  crypto.getRandomValues(bytes)
  const suffix = Array.from(bytes)
    .map((item) => item.toString(16).padStart(2, '0'))
    .join('')
  return `oc${suffix}`
}

function normalizeZoneIdList(value) {
  if (!Array.isArray(value)) return []

  return Array.from(new Set(value.map((item) => normalizeText(String(item || ''))).filter(Boolean)))
}

export async function handleManagedDomainsRequest({ env, url }) {
  const path = url.pathname
  try {
    const domains = await listManagedDomains(env)
    return jsonResponse({ ok: true, domains })
  } catch (error) {
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    logError('Managed domains query failed', error, { path })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleManagedDomainSyncRequest({ env, url }) {
  const path = url.pathname
  try {
    const syncedAt = new Date().toISOString()
    const zones = await listCloudflareZones(env)
    const domains = await syncManagedDomains(env, zones, syncedAt)

    return jsonResponse({
      ok: true,
      synced_count: zones.length,
      synced_at: syncedAt,
      domains,
    })
  } catch (error) {
    if (error instanceof ManagedDomainSyncGuardError) {
      return jsonResponse({ ok: false, error: error.message }, 409)
    }
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    if (isCloudflareTokenMissing(error)) {
      return jsonResponse({ ok: false, error: 'CLOUDFLARE_API_TOKEN 未配置' }, 503)
    }
    logError('Managed domains sync failed', error, { path })
    return jsonResponse({ ok: false, error: 'Sync failed' }, 500)
  }
}

export async function handleManagedDomainPolicyRequest({ request, env, url, params }) {
  const path = url.pathname
  const zoneId = params.zoneId
  const payload = await parseJsonPayload(request, path, 'Managed domain policy')
  if (payload == null) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  try {
    const existing = await selectManagedDomainByZoneId(env, zoneId)
    if (!existing) {
      return jsonResponse({ ok: false, error: 'Not found' }, 404)
    }

    const hasIssuableEnabled = Object.prototype.hasOwnProperty.call(payload, 'issuable_enabled')
    const nextIssuableEnabled = hasIssuableEnabled
      ? parseIssuableEnabled(payload?.issuable_enabled)
      : existing.issuable_enabled
    if (nextIssuableEnabled == null) {
      return jsonResponse({ ok: false, error: 'Invalid issuable_enabled' }, 400)
    }

    const nextNote = Object.prototype.hasOwnProperty.call(payload, 'note')
      ? normalizeText(payload?.note).slice(0, 200)
      : existing.note
    const updatedAt = new Date().toISOString()
    const domain = await updateManagedDomainPolicy(
      env,
      zoneId,
      {
        issuable_enabled: nextIssuableEnabled,
        note: nextNote,
      },
      updatedAt
    )

    return jsonResponse({ ok: true, domain })
  } catch (error) {
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    logError('Managed domain policy update failed', error, { path, zoneId })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleManagedDomainBatchPolicyRequest({ request, env, url }) {
  const path = url.pathname
  const payload = await parseJsonPayload(request, path, 'Managed domain batch policy')
  if (payload == null) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  const zoneIds = normalizeZoneIdList(payload?.zone_ids)
  if (zoneIds.length === 0) {
    return jsonResponse({ ok: false, error: 'Missing zone_ids' }, 400)
  }
  if (zoneIds.length > MAX_BATCH_DOMAIN_ZONE_IDS) {
    return jsonResponse(
      { ok: false, error: `Too many zone_ids (max ${MAX_BATCH_DOMAIN_ZONE_IDS})` },
      400
    )
  }

  const issuableEnabled = parseIssuableEnabled(payload?.issuable_enabled)
  if (issuableEnabled == null) {
    return jsonResponse({ ok: false, error: 'Invalid issuable_enabled' }, 400)
  }

  try {
    const rows = await selectManagedDomainsByZoneIds(env, zoneIds)
    const existingZoneIds = new Set(rows.map((row) => row.zone_id))
    const updatedAt = new Date().toISOString()

    if (rows.length > 0) {
      await updateManagedDomainsIssuable(
        env,
        rows.map((row) => row.zone_id),
        issuableEnabled,
        updatedAt
      )
    }

    const updated = zoneIds.filter((zoneId) => existingZoneIds.has(zoneId))
    const missing = zoneIds.filter((zoneId) => !existingZoneIds.has(zoneId))

    return jsonResponse({
      ok: true,
      updated,
      missing,
      updated_count: updated.length,
      issuable_enabled: issuableEnabled,
    })
  } catch (error) {
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    logError('Managed domain batch policy update failed', error, { path })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleIssuableDomainsRequest({ env, url }) {
  const path = url.pathname
  try {
    return jsonResponse({ ok: true, domains: await listIssuableDomains(env) })
  } catch (error) {
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    logError('Issuable domains query failed', error, { path })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

async function readMailboxOptions(request) {
  try {
    const body = await request.text()
    return body === '' ? {} : JSON.parse(body)
  } catch {
    return null
  }
}

export async function handleMailboxCreateRequest({ request, env, url }) {
  const path = url.pathname
  const options = await readMailboxOptions(request)
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
  }

  const localPart = normalizeText(options.local_part)
  if (Object.hasOwn(options, 'local_part') &&
      (localPart.length > 64 || !MAILBOX_LOCAL_PART_PATTERN.test(localPart))) {
    return jsonResponse({ ok: false, error: 'Invalid local_part' }, 400)
  }

  const requestedDomain = normalizeText(options.domain).toLowerCase()
  if (Object.hasOwn(options, 'domain') &&
      (!requestedDomain || /[@\s]/.test(requestedDomain))) {
    return jsonResponse({ ok: false, error: 'Invalid domain' }, 400)
  }

  try {
    const domains = await listIssuableDomains(env)
    if (domains.length === 0) {
      return jsonResponse({ ok: false, error: 'No issuable domains configured' }, 409)
    }

    const domain = requestedDomain
      ? domains.find((candidate) => candidate.toLowerCase() === requestedDomain)
      : domains[randomIndex(domains.length)]
    if (!domain) {
      return jsonResponse({ ok: false, error: 'Domain is not issuable' }, 409)
    }

    const issuedLocalPart = localPart ? localPart.toLowerCase() : generateLocalPart()
    const issuedAt = new Date().toISOString()

    return jsonResponse({
      ok: true,
      mailbox: {
        address: `${issuedLocalPart}@${domain}`,
        domain,
        local_part: issuedLocalPart,
        issued_at: issuedAt,
      },
    })
  } catch (error) {
    if (isManagedDomainsTableMissing(error)) {
      return missingManagedDomainsTableResponse()
    }
    logError('Managed address generation failed', error, { path })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}
