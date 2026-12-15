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
const MAILBOX_ALPHABETS = {
  hex: '0123456789abcdef',
  digit: '0123456789',
  lower: 'abcdefghijklmnopqrstuvwxyz',
}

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
  return Array.from(bytes)
    .map((item) => item.toString(16).padStart(2, '0'))
    .join('')
}

function parseMailboxPattern(pattern) {
  const invalid = () => new DomainServiceError('Invalid pattern', 400)
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > 576) {
    throw invalid()
  }

  const token = /[a-z0-9_-]+|\{(hex|digit|lower):([1-9][0-9]?)\}/y
  const parts = []
  let length = 0
  let possibilities = 1n
  while (token.lastIndex < pattern.length) {
    const match = token.exec(pattern)
    if (!match) throw invalid()
    const [, kind, count] = match
    if (!kind) {
      length += match[0].length
      parts.push(match[0])
    } else {
      const size = Number(count)
      const alphabet = MAILBOX_ALPHABETS[kind]
      length += size
      parts.push({ size, alphabet })
      possibilities *= BigInt(alphabet.length) ** BigInt(size)
    }
    if (length > 64) throw invalid()
  }
  if (possibilities < (1n << 40n)) throw invalid()
  return parts
}

function expandMailboxPattern(parts) {
  const bytes = new Uint8Array(64)
  let offset = bytes.length
  return parts.map((part) => {
    if (typeof part === 'string') return part
    const { alphabet, size } = part
    const cutoff = 256 - (256 % alphabet.length)
    let value = ''
    while (value.length < size) {
      if (offset === bytes.length) {
        crypto.getRandomValues(bytes)
        offset = 0
      }
      const byte = bytes[offset++]
      if (byte < cutoff) value += alphabet[byte % alphabet.length]
    }
    return value
  }).join('')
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

function parseRequestedDomains(options) {
  if (!Object.hasOwn(options, 'domain')) return null

  const values = Array.isArray(options.domain) ? options.domain : [options.domain]
  const domains = values.map((value) => normalizeText(value).toLowerCase())
  if (!domains.length || domains.some((domain) => !domain || /[@\s]/.test(domain))) {
    throw new DomainServiceError('Invalid domain', 400)
  }
  return new Set(domains)
}

function selectEligibleDomains(domains, requested) {
  if (!domains.length) {
    throw new DomainServiceError('No issuable domains configured', 409)
  }
  if (!requested) return domains

  const matches = new Map()
  for (const domain of domains) {
    const key = domain.toLowerCase()
    if (requested.has(key) && !matches.has(key)) matches.set(key, domain)
  }
  if (matches.size !== requested.size) {
    throw new DomainServiceError('Domain is not issuable', 409)
  }
  return [...matches.values()]
}

export async function issueMailbox(env, options) {
  if (Object.keys(options).some((key) => key !== 'domain' && key !== 'pattern')) {
    throw new DomainServiceError('Invalid request fields: use domain or pattern', 400)
  }

  const requested = parseRequestedDomains(options)
  const pattern = Object.hasOwn(options, 'pattern') ? parseMailboxPattern(options.pattern) : null
  const eligible = selectEligibleDomains(await listIssuableDomains(env), requested)
  const domain = eligible[randomIndex(eligible.length)]
  const localPart = pattern ? expandMailboxPattern(pattern) : generateLocalPart()
  return { address: `${localPart}@${domain}` }
}
