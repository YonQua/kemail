import { jsonResponse } from '../http/response.js'
import { parseJsonPayload } from '../http/request-input.js'
import { DAY_IN_MS } from '../shared/constants.js'

const iso = time => new Date(time).toISOString()
const reply = data => jsonResponse({ ok: true, ...data }, 200, { 'Cache-Control': 'no-store' })
const invalid = () => jsonResponse({ ok: false, error: 'Invalid audit filter' }, 400)

export async function deletionSummary({ env: { DB }, url }) {
  const days = Number(url.searchParams.get('days') ?? 1)
  if (![1, 7, 14, 30].includes(days)) return invalid()
  const now = Date.now()
  const today = iso(now).slice(0, 10)
  const day = iso(now - (days - 1) * DAY_IN_MS).slice(0, 10)
  const end = iso(now + DAY_IN_MS).slice(0, 10)
  const [boundary, metrics, events] = await DB.batch([
    DB.prepare(`SELECT started_at, coalesce((SELECT max(id) FROM mail_deletion_events),0) AS max_id FROM mail_audit_start`),
    DB.prepare('SELECT day, deleted_total FROM mail_daily_metrics WHERE day>=? AND day<?').bind(day, end),
    DB.prepare(`SELECT substr(deleted_at,1,10) day, source, rule_id, count(*) n
      FROM mail_deletion_events WHERE deleted_at>=? AND deleted_at<? GROUP BY day,source,rule_id`).bind(day, end),
  ])
  const { started_at: started, max_id } = boundary.results[0]
  const sources = {}
  const rules = {}
  const daily = new Map(metrics.results.map(row => [row.day, row.deleted_total]))
  const total = metrics.results.reduce((sum, row) => sum + row.deleted_total, 0)
  const todayTotal = daily.get(today) ?? 0
  for (const row of events.results) {
    const { source, rule_id, n } = row
    sources[source] = (sources[source] || 0) + n
    if (rule_id) rules[rule_id] = (rules[rule_id] || 0) + n
    daily.set(row.day, (daily.get(row.day) ?? 0) - n)
  }
  let missing = 0
  const discrepancies = []
  for (const [date, difference] of daily) {
    if (!difference) continue
    if (difference > 0 && date <= started.slice(0, 10)) missing += difference
    else discrepancies.push({ day: date, difference })
  }
  return reply({ day, end, started, today, todayTotal, max_id, total, sources, rules, missing, discrepancies })
}

const runs = {
  table: 'mail_cleanup_runs', time: 'started_at',
  fields: 'id,group_id,source,actor_role,rule_id,rule_name,retention_days,started_at,finished_at,status,match_count,deleted_count,error',
  sources: ['rule','retention'],
}
const events = {
  table: 'mail_deletion_events', time: 'deleted_at',
  fields: `id,message_id,sender,recipient,received_at,deleted_at,source,actor_role,run_id,rule_id,
    (SELECT rule_name FROM mail_cleanup_runs WHERE id=mail_deletion_events.run_id) rule_name`,
  sources: ['rule','retention','single','batch','consume'],
}

export function listRuns({ env, url }) {
  return queryAudit(env.DB, runs, Object.fromEntries(url.searchParams))
}

export async function listDeletions({ env, request }) {
  const input = await parseJsonPayload(request, 'Deletion query')
  return input ? queryAudit(env.DB, events, input) : invalid()
}

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const integer = value => /^\d+$/.test(String(value)) && ['number','string'].includes(typeof value) && Number.isSafeInteger(Number(value))
function dateIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{3})?Z)?$/.test(value)) return
  const stamp = Date.parse(value)
  if (Number.isFinite(stamp) && iso(stamp).startsWith(value.slice(0,10))) return iso(stamp)
}

async function queryAudit(DB, kind, input) {
  const { time, fields, table } = kind
  const limit = input.limit ?? 50
  if (!integer(limit) || limit < 1 || limit > 100) return invalid()
  const where = [time + ' >= ?']
  const args = [iso(Date.now() - 30 * DAY_IN_MS)]
  const filters = {
    source: v => kind.sources.includes(v),
    actor_role: v => ['admin','consume','system'].includes(v),
    rule_id: v => integer(v) && v > 0,
    ...(kind === runs
      ? { group_id: uuid, status: v => ['success','running','failed','partial','skipped','interrupted'].includes(v) }
      : { run_id: uuid, message_id: v => integer(v) && v > 0 }),
  }
  for (const [key, validate] of Object.entries(filters)) {
    const value = input[key]
    if (value === undefined || value === '') continue
    if (!validate(value)) return invalid()
    where.push(key + '=?')
    args.push(value)
  }
  for (const key of ['from','to']) {
    if (input[key] === undefined || input[key] === '') continue
    const date = dateIso(input[key])
    if (!date) return invalid()
    where.push(time + (key === 'from' ? '>=?' : '<?'))
    args.push(date)
  }
  if (input.from && input.to && dateIso(input.from) >= dateIso(input.to)) return invalid()
  if (kind === events && input.max_id !== undefined) {
    if (!integer(input.max_id)) return invalid()
    where.push('id<=?')
    args.push(Number(input.max_id))
  }
  if (kind === events && input.q) {
    if (typeof input.q !== 'string' || input.q.length > 320) return invalid()
    where.push('(message_id=? OR instr(lower(sender),?) OR instr(recipient,?))')
    const q = input.q.trim().toLowerCase()
    args.push(q,q,q)
  }
  if (input.cursor) {
    if (typeof input.cursor !== 'string') return invalid()
    const [stamp,id,...extra] = input.cursor.split('|')
    if (extra.length || dateIso(stamp) !== stamp || (kind === runs ? !uuid(id) : !integer(id) || id < 1)) return invalid()
    where.push(`(${time},id)<(?,?)`)
    args.push(stamp,id)
  }
  const { results } = await DB.prepare(`SELECT ${fields} FROM ${table}
    WHERE ${where.join(' AND ')} ORDER BY ${time} DESC,id DESC LIMIT ?`).bind(...args,Number(limit)+1).all()
  const items = results.slice(0,limit)
  const last = items.at(-1)
  return reply({ items, cursor: results.length > limit ? last[time]+'|'+last.id : null })
}

export async function pruneAudit({ DB }) {
  const cutoff = iso(Date.now() - 30 * DAY_IN_MS)
  for (const [table, time] of [['mail_deletion_events','deleted_at'],['mail_cleanup_runs','started_at']]) {
    for (let i = 0; i < 10; i++) {
      const result = await DB.prepare(`DELETE FROM ${table} WHERE id IN
        (SELECT id FROM ${table} WHERE ${time}<? LIMIT 1000)`).bind(cutoff).run()
      if (result.meta.changes < 1000) break
    }
  }
  await DB.prepare("UPDATE mail_cleanup_runs SET status='interrupted' WHERE status='running' AND started_at<?")
    .bind(iso(Date.now()-3600000)).run()
}
