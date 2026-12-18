import { jsonResponse } from '../http/response.js'
import { validMessageId } from './format.js'
import groups from '../../shared/delivery-groups.json' with { type: 'json' }

const listKeys = new Set(['q', 'from', 'to', 'domain', 'status', 'sort', 'start', 'end', 'cursor', 'limit'])
const known = Object.values(groups).flat()
const domain = "lower(substr(sender,instr(sender,'@')+1))"
const invalid = () => jsonResponse({ ok: false, code: 'INVALID_INPUT', error: 'INVALID_INPUT' }, 400)

export async function listSent(db, params, fields) {
  if (params.has('view')) {
    if (params.size !== 1 || params.get('view') !== 'domains') return invalid()
    const { results } = await db.prepare(
      `SELECT DISTINCT ${domain} AS domain FROM outbound_messages ORDER BY domain`,
    ).all()
    return jsonResponse({ ok: true, domains: results.map((r) => r.domain) })
  }
  const keys = new Set(params.keys())
  if (keys.size !== params.size || [...keys].some(key => !listKeys.has(key))) return invalid()
  const get = (key) => params.get(key)?.trim() || ''
  const sort = params.get('sort') ?? 'desc'
  const limit = Number(params.get('limit') ?? 30)
  if (
    !['asc', 'desc'].includes(sort) || !Number.isInteger(limit) || limit < 1 || limit > 100
  ) return invalid()
  const where = []
  const args = []
  function add(sql, ...values) {
    where.push(sql)
    args.push(...values)
  }
  if (params.has('cursor')) {
    try {
      const cursor = JSON.parse(atob(get('cursor')))
      if (!Array.isArray(cursor) || cursor.length !== 3 || cursor.some(value => typeof value !== 'string')) return invalid()
      const [order, time, id] = cursor
      if (order !== sort || new Date(time).toISOString() !== time || !validMessageId(id)) return invalid()
      add(`(updated_at,id) ${sort === 'desc' ? '<' : '>'} (?,?)`, time, id)
    } catch {
      return invalid()
    }
  }
  const q = get('q')
  if (q) {
    add(
      '(instr(lower(subject),lower(?)) OR instr(lower(sender),lower(?)) OR instr(lower(recipient),lower(?)))',
      q,
      q,
      q,
    )
  }
  if (get('domain')) add(domain + '=?', get('domain').toLowerCase())
  if (get('from')) add('sender=? COLLATE NOCASE', get('from'))
  if (get('to')) add('recipient=? COLLATE NOCASE', get('to'))
  for (const key of ['start', 'end']) {
    if (!get(key)) continue
    const time = Date.parse(get(key))
    if (!Number.isFinite(time)) return invalid()
    add(key === 'start' ? 'updated_at>=?' : 'updated_at<?', new Date(time).toISOString())
  }
  if (get('start') && get('end') && Date.parse(get('start')) >= Date.parse(get('end'))) return invalid()
  const status = get('status')
  if (status && status !== 'unknown' && !Object.hasOwn(groups, status)) return invalid()
  const filter = status
    ? `WHERE status ${status === 'unknown' ? 'NOT' : ''} IN (SELECT value FROM json_each(?))`
    : ''
  if (status) args.push(JSON.stringify(groups[status] ?? known))
  const { results } = await db.prepare(`SELECT * FROM (
    SELECT ${fields},substr(body,1,120) AS preview FROM outbound_messages ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ) ${filter} ORDER BY updated_at ${sort},id ${sort} LIMIT ?`)
    .bind(...args, limit + 1).all()
  const more = results.length > limit
  const messages = results.slice(0, limit)
  for (const row of messages) row.preview = row.preview.replace(/\s+/g, ' ').trim()
  const last = messages.at(-1)
  return jsonResponse({
    ok: true,
    messages,
    more,
    next_cursor: more ? btoa(JSON.stringify([sort, last.updated_at, last.id])) : null,
  })
}
