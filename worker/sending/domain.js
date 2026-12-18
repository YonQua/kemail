import { ensureDnsRecords } from '../domains/cloudflare.js'
import { ResendError } from './providers/resend.js'

export const FREE_DOMAIN_LIMIT = 3

export async function resendDomains(client) {
  const domains = new Map()
  const seen = new Set()
  let cursor
  do {
    const page = await client.listDomains(cursor)
    for (const domain of page.domains) domains.set(domain.name.toLowerCase(), domain)
    cursor = page.nextCursor
    if (seen.has(cursor)) throw new ResendError('UPSTREAM_ERROR')
    seen.add(cursor)
  } while (cursor)
  return domains
}

function sendingRecords(domain, records) {
  const expected = new Set(['DKIM:TXT:resend._domainkey'])
  if (!Array.isArray(records)) throw new ResendError('UNSUPPORTED_DNS')
  // Resend may include the delegated subdomain in names relative to the parent zone.
  records = records.map(record => {
    const match = /^(resend\._domainkey|rsend|send)\.(.+)$/.exec(record.name)
    if (!match || !(match[2] === domain || domain.startsWith(match[2] + '.'))) return record
    return { ...record, name: match[1] }
  })
  // rsend is a separate alias and can accompany either send configuration.
  const hasAlias = records.some(r => r.record === 'SPF' && r.name === 'rsend')
  if (hasAlias) expected.add('SPF:CNAME:rsend')
  if (records.some(r => r.record === 'SPF' && r.name === 'send' && r.type === 'CNAME')) {
    if (!hasAlias) throw new ResendError('UNSUPPORTED_DNS')
    expected.add('SPF:CNAME:send')
  } else {
    expected.add('SPF:TXT:send')
    expected.add('SPF:MX:send')
  }
  const result = []
  for (const { record, name, type, value, priority } of records) {
    if (!['DKIM', 'SPF'].includes(record)) continue
    if (!expected.delete([record, type, name].join(':')) ||
        typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value) ||
        (type === 'MX' && !Number.isInteger(priority))) throw new ResendError('UNSUPPORTED_DNS')
    const content = type === 'TXT' ? value : value.toLowerCase().replace(/\.$/, '')
    result.push({ type, name: name + '.' + domain, content, ttl: 1,
      ...(type === 'CNAME' && { proxied: false }), ...(type === 'MX' && { priority }) })
  }
  if (expected.size) throw new ResendError('UNSUPPORTED_DNS')
  return result
}

export async function configureDomain(env, client, domain, zoneId, apply, remote, signal) {
  const existing = remote.get(domain)
  if (!existing && !apply) return { status: 'absent' }
  const info = existing ? await client.getDomain(existing.id) : await client.createDomain(domain)
  if (!info?.id || info.name?.toLowerCase() !== domain) throw new ResendError('UPSTREAM_ERROR')
  if (info.capabilities?.sending === 'disabled') throw new ResendError('SENDING_DISABLED')
  if (!apply || info.status === 'verified') return { status: info.status }
  const records = sendingRecords(domain, info.records)
  let conflict
  try {
    conflict = await ensureDnsRecords(env, zoneId, records, signal)
  } catch (cause) {
    const error = new ResendError('DNS_FAILED', cause.status || 0)
    error.stage = cause.stage
    error.upstreamMessage = cause.detail
    throw error
  }
  if (conflict) return { status: 'conflict', conflict }
  if (info.status !== 'pending') await client.verifyDomain(info.id)
  return { status: 'pending' }
}
