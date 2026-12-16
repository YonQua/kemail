import { buildMessageCountQuery, buildMessageListQuery, buildMessageFilterConditions, hasMessageAddressFilter, MESSAGE_TABLE, RECIPIENT_TAG_IDS } from './query.js'

export { MESSAGE_TABLE }

const MESSAGE_SUMMARY_FIELDS =
  'id, recipient, sender, original_sender, original_recipient, subject, preview_text, received_at, is_read'
const MESSAGE_DETAIL_FIELDS =
  'id, recipient, sender, original_sender, original_recipient, subject, preview_text, text_body, html_body, raw_source, headers_json, attachments_json, artifacts_json, source_available, source_truncated, parse_status, received_at, is_read'
// Keep the schema check for raw_source while excluding its value from the D1 result.
const MESSAGE_DETAIL_FIELDS_WITHOUT_SOURCE = MESSAGE_DETAIL_FIELDS.replace(
  'raw_source',
  "CASE WHEN 0 THEN raw_source ELSE '' END AS raw_source"
)

export function isMessagesTableMissing(error) {
  return String(error?.message || '').includes(`no such table: ${MESSAGE_TABLE}`)
}

export async function insertMessage(env, message) {
  return env.DB.prepare(
    `INSERT INTO ${MESSAGE_TABLE} (
      recipient,
      sender,
      original_sender,
      original_recipient,
      subject,
      preview_text,
      text_body,
      html_body,
      raw_source,
      headers_json,
      attachments_json,
      artifacts_json,
      source_available,
      source_truncated,
      parse_status,
      received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      message.recipient,
      message.sender,
      message.original_sender ?? null,
      message.original_recipient ?? null,
      message.subject,
      message.preview_text,
      message.text_body,
      message.html_body,
      message.raw_source,
      message.headers_json,
      message.attachments_json,
      message.artifacts_json,
      message.source_available ? 1 : 0,
      message.source_truncated ? 1 : 0,
      message.parse_status,
      message.received_at
    )
    .run()
}

export async function consumeLatestMessageRow(env, { filters, effect, includeSource }) {
  if (!filters || !hasMessageAddressFilter(filters)) return null
  const { conditions, params } = buildMessageFilterConditions(filters)

  const fields = !includeSource
    ? MESSAGE_DETAIL_FIELDS_WITHOUT_SOURCE
    : MESSAGE_DETAIL_FIELDS
  const selection = `
    WHERE ${conditions.join(' AND ')}
    ORDER BY received_at DESC, id DESC
    LIMIT 1
  `

  if (effect === 'none') {
    return env.DB.prepare(
      `SELECT ${fields}
       FROM ${MESSAGE_TABLE}
       ${selection}`
    )
      .bind(...params)
      .first()
  }

  if (effect === 'mark_read') {
    return env.DB.prepare(
      `UPDATE ${MESSAGE_TABLE}
       SET is_read = 1
       WHERE id = (
         SELECT id FROM ${MESSAGE_TABLE} ${selection}
       )
       RETURNING ${fields}`
    )
      .bind(...params)
      .first()
  }

  if (effect === 'delete') {
    return env.DB.prepare(
      `DELETE FROM ${MESSAGE_TABLE}
       WHERE id = (
         SELECT id FROM ${MESSAGE_TABLE} ${selection}
       )
       RETURNING ${fields}`
    )
      .bind(...params)
      .first()
  }

  return null
}

export async function selectMessageRowById(env, id, { includeSource = true } = {}) {
  const fields = includeSource ? MESSAGE_DETAIL_FIELDS : MESSAGE_DETAIL_FIELDS_WITHOUT_SOURCE
  return env.DB.prepare(`SELECT ${fields} FROM ${MESSAGE_TABLE} WHERE id = ?`)
    .bind(id)
    .first()
}

export async function deleteMessagesByIdsReturning(env, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return []

  const out = await env.DB.prepare(
    `DELETE FROM ${MESSAGE_TABLE} WHERE id IN (SELECT value FROM json_each(?)) RETURNING id`
  )
    .bind(JSON.stringify(ids))
    .all()

  return Array.isArray(out?.results) ? out.results.map((row) => Number(row.id)) : []
}

export function deleteMessagesBefore(env, cutoffIso) {
  return env.DB.prepare(`DELETE FROM ${MESSAGE_TABLE} WHERE received_at < ?`)
    .bind(cutoffIso)
    .run()
}

export async function deleteMessageById(env, id) {
  return env.DB.prepare(`DELETE FROM ${MESSAGE_TABLE} WHERE id = ?`).bind(id).run()
}

export async function deleteMessagesByIds(env, ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { meta: { changes: 0 } }
  }

  return env.DB.prepare(`DELETE FROM ${MESSAGE_TABLE} WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids))
    .run()
}

export async function updateMessageReadState(env, ids, value) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { meta: { changes: 0 } }
  }

  return env.DB.prepare(
    `UPDATE ${MESSAGE_TABLE} SET is_read = ? WHERE id IN (SELECT value FROM json_each(?))`
  )
    .bind(value ? 1 : 0, JSON.stringify(ids))
    .run()
}

export async function readLatestMessageId(env) {
  const row = await env.DB.prepare(`SELECT MAX(id) AS id FROM ${MESSAGE_TABLE}`).first()
  return Number(row?.id || 0)
}

export async function hasNewMatchingMessage(env, filters, afterId, latestId) {
  const { conditions, params } = buildMessageFilterConditions(filters)
  conditions.unshift('id > ?', 'id <= ?')
  const row = await env.DB.prepare(
    `SELECT id FROM ${MESSAGE_TABLE} NOT INDEXED WHERE ${conditions.join(' AND ')} LIMIT 1`
  ).bind(afterId, latestId, ...params).first()
  return Boolean(row)
}

export function readMessagePage(env, filters, page) {
  const fields = `${MESSAGE_SUMMARY_FIELDS}, recipient_key, ${RECIPIENT_TAG_IDS}`
  const list = buildMessageListQuery(fields, { ...filters, ...page })
  const count = page.includeTotal === false ? null : buildMessageCountQuery(filters)
  return Promise.all([
    env.DB.prepare(list.sql).bind(...list.params).all(),
    count ? env.DB.prepare(count.sql).bind(...count.params).first() : null,
  ])
}

export async function summarizeRecipients(env, addresses) {
  if (!addresses.length) return new Map()
  const { results } = await env.DB.prepare(`
    SELECT recipient_key, count(*) FILTER (WHERE is_read = 0) AS unread_count,
      max(received_at) AS last_received_at
    FROM emails WHERE recipient_key IN (${addresses.map(() => '?').join(',')})
    GROUP BY recipient_key`).bind(...addresses).all()
  return new Map(results.map(({ recipient_key, ...summary }) => [recipient_key, summary]))
}
