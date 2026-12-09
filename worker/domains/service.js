import { parseBooleanFlag } from '../http/request-input.js'
import { normalizeText } from '../shared/text.js'
import { listCloudflareZones } from './cloudflare.js'
import {
  listIssuableDomains,
  selectManagedDomainByZoneId,
  selectManagedDomainsByZoneIds,
  syncManagedDomains,
  updateManagedDomainPolicy,
  updateManagedDomainsIssuable,
} from './store.js'

const MAX_BATCH_DOMAIN_ZONE_IDS = 200
const MAILBOX_LOCAL_PART_PATTERN = /^[A-Za-z0-9_+\-]+(?:\.[A-Za-z0-9_+\-]+)*$/

export class DomainServiceError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'DomainServiceError'
    this.status = status
  }
}

function parseIssuableEnabled(value) {
  const parsed = parseBooleanFlag(value, null)
  return parsed == null ? null : parsed ? 1 : 0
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
  return Array.from(
    new Set(value.map((item) => normalizeText(String(item || ''))).filter(Boolean))
  )
}

export async function syncDomainPool(env, now = new Date(), options = {}) {
  const syncedAt = now.toISOString()
  const zones = await listCloudflareZones(env)
  const domains = await syncManagedDomains(env, zones, syncedAt, options)
  return {
    synced_count: zones.length,
    synced_at: syncedAt,
    domains,
  }
}

export async function updateSingleDomainPolicy(env, zoneId, payload, now = new Date()) {
  const existing = await selectManagedDomainByZoneId(env, zoneId)
  if (!existing) {
    throw new DomainServiceError('Not found', 404)
  }

  const hasIssuableEnabled = Object.prototype.hasOwnProperty.call(payload, 'issuable_enabled')
  const nextIssuableEnabled = hasIssuableEnabled
    ? parseIssuableEnabled(payload?.issuable_enabled)
    : existing.issuable_enabled
  if (nextIssuableEnabled == null) {
    throw new DomainServiceError('Invalid issuable_enabled', 400)
  }

  const nextNote = Object.prototype.hasOwnProperty.call(payload, 'note')
    ? normalizeText(payload?.note).slice(0, 200)
    : existing.note

  return updateManagedDomainPolicy(
    env,
    zoneId,
    { issuable_enabled: nextIssuableEnabled, note: nextNote },
    now.toISOString()
  )
}

export async function batchUpdateDomainPolicy(env, payload, now = new Date()) {
  const zoneIds = normalizeZoneIdList(payload?.zone_ids)
  if (zoneIds.length === 0) {
    throw new DomainServiceError('Missing zone_ids', 400)
  }
  if (zoneIds.length > MAX_BATCH_DOMAIN_ZONE_IDS) {
    throw new DomainServiceError(`Too many zone_ids (max ${MAX_BATCH_DOMAIN_ZONE_IDS})`, 400)
  }

  const issuableEnabled = parseIssuableEnabled(payload?.issuable_enabled)
  if (issuableEnabled == null) {
    throw new DomainServiceError('Invalid issuable_enabled', 400)
  }

  const rows = await selectManagedDomainsByZoneIds(env, zoneIds)
  const existingZoneIds = new Set(rows.map((row) => row.zone_id))

  if (rows.length > 0) {
    await updateManagedDomainsIssuable(
      env,
      rows.map((row) => row.zone_id),
      issuableEnabled,
      now.toISOString()
    )
  }

  const updated = zoneIds.filter((zoneId) => existingZoneIds.has(zoneId))
  const missing = zoneIds.filter((zoneId) => !existingZoneIds.has(zoneId))

  return {
    updated,
    missing,
    updated_count: updated.length,
    issuable_enabled: issuableEnabled,
  }
}

export async function issueMailbox(env, options, now = new Date()) {
  const localPart = normalizeText(options.local_part)
  if (
    Object.hasOwn(options, 'local_part') &&
    (localPart.length > 64 || !MAILBOX_LOCAL_PART_PATTERN.test(localPart))
  ) {
    throw new DomainServiceError('Invalid local_part', 400)
  }

  const requestedDomain = normalizeText(options.domain).toLowerCase()
  if (
    Object.hasOwn(options, 'domain') &&
    (!requestedDomain || /[@\s]/.test(requestedDomain))
  ) {
    throw new DomainServiceError('Invalid domain', 400)
  }

  const domains = await listIssuableDomains(env)
  if (domains.length === 0) {
    throw new DomainServiceError('No issuable domains configured', 409)
  }

  const domain = requestedDomain
    ? domains.find((candidate) => candidate.toLowerCase() === requestedDomain)
    : domains[randomIndex(domains.length)]
  if (!domain) {
    throw new DomainServiceError('Domain is not issuable', 409)
  }

  const issuedLocalPart = localPart ? localPart.toLowerCase() : generateLocalPart()

  return {
    address: `${issuedLocalPart}@${domain}`,
    domain,
    local_part: issuedLocalPart,
    issued_at: now.toISOString(),
  }
}
