import { normalizeText } from '../shared/text.js'

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4'
const CLOUDFLARE_ZONE_PAGE_SIZE = 50

function extractCloudflareErrorMessage(payload) {
  const errors = Array.isArray(payload?.errors) ? payload.errors : []
  const parts = errors.map((item) => normalizeText(item?.message || item?.code)).filter(Boolean)

  if (parts.length > 0) {
    return parts.join('; ')
  }

  return normalizeText(payload?.message) || 'Cloudflare API request failed'
}

function normalizeZoneRecord(zone) {
  return {
    zone_id: normalizeText(zone?.id),
    domain: normalizeText(zone?.name),
    zone_status: normalizeText(zone?.status),
  }
}

async function requestCloudflareJson(url, env, fetchFn, record, dns = false) {
  const apiToken = normalizeText(env.CLOUDFLARE_API_TOKEN)
  if (!apiToken) {
    throw new Error('CLOUDFLARE_API_TOKEN is not configured')
  }

  const response = await fetchFn(url, {
    method: record ? 'POST' : 'GET',
    ...(dns && {
      redirect: 'error',
      signal: env.dnsDeadline ? AbortSignal.any([env.dnsDeadline, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    }),
    body: record ? JSON.stringify(record) : undefined,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      Accept: 'application/json',
      ...(record && { 'Content-Type': 'application/json' }),
    },
  })

  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch (_) {
    payload = null
  }

  if (!response.ok || payload?.success === false) {
    const error = new Error(extractCloudflareErrorMessage(payload))
    error.status = response.status
    const code = payload?.errors?.[0]?.code
    if (Number.isSafeInteger(code)) error.cloudflareCode = code
    throw error
  }

  return payload || {}
}

export async function listCloudflareZones(env, options = {}) {
  const fetchFn = typeof options.fetchFn === 'function' ? options.fetchFn : fetch
  const zones = []
  let page = 1
  let totalPages = 1

  do {
    const url = new URL(`${CLOUDFLARE_API_BASE}/zones`)
    url.searchParams.set('page', String(page))
    url.searchParams.set('per_page', String(CLOUDFLARE_ZONE_PAGE_SIZE))

    const payload = await requestCloudflareJson(url.toString(), env, fetchFn)
    const results = Array.isArray(payload?.result) ? payload.result : []

    zones.push(...results.map(normalizeZoneRecord).filter((item) => item.zone_id && item.domain))
    totalPages = Number(payload?.result_info?.total_pages || 1)
    page += 1
  } while (page <= totalPages)

  return zones.sort((left, right) => left.domain.localeCompare(right.domain))
}

async function dnsRequest(url, env, record) {
  try {
    return await requestCloudflareJson(url, env, fetch, record, true)
  } catch (cause) {
    const error = new Error('Cloudflare DNS request failed', { cause })
    error.stage = record ? 'dns_write' : 'dns_read'
    error.status = cause.status || 0
    const code = cause.cloudflareCode
    const reason = !normalizeText(env.CLOUDFLARE_API_TOKEN) ? 'Worker 未配置 CLOUDFLARE_API_TOKEN'
      : cause.name === 'TimeoutError' ? '请求超时'
      : code ? 'Cloudflare 错误码 ' + code : error.status ? 'Cloudflare 拒绝请求' : '网络请求未完成'
    error.detail = (record ? record.type + ' ' + record.name : url.searchParams.get('name')) + ' · ' + reason
    throw error
  }
}

export async function ensureDnsRecords(source, zoneId, records, dnsDeadline) {
  const env = { CLOUDFLARE_API_TOKEN: source.CLOUDFLARE_API_TOKEN, dnsDeadline }
  const base = `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(zoneId)}/dns_records`
  const missing = []
  // Check all names before creating anything. Never replace an existing record.
  const names = [...new Set(records.map(record => record.name))]
  const byName = new Map(await Promise.all(names.map(async name => {
    const url = new URL(base)
    url.searchParams.set('name', name)
    const { result, result_info } = await dnsRequest(url, env)
    if (!Array.isArray(result) || result_info?.total_count > result.length) throw new Error('Incomplete DNS response')
    return [name, result]
  })))
  for (const record of records) {
    const matches = byName.get(record.name).filter(r => r.type === record.type || r.type === 'CNAME' || record.type === 'CNAME')
    if (!matches.length) {
      missing.push(record)
      continue
    }
    const current = matches[0]
    const content = record.type === 'TXT'
      ? current.content.replace(/^"|"$/g, '').replace(/"\s*"/g, '')
      : current.content.toLowerCase().replace(/\.$/, '')
    if (matches.length !== 1 || current.type !== record.type || current.proxied ||
        content !== record.content || (record.type === 'MX' && current.priority !== record.priority)) {
      return record.name
    }
  }
  for (const record of missing) {
    const response = await dnsRequest(base, env, record)
    if (!response.result?.id) throw new Error('DNS write not confirmed')
  }
  return null
}
