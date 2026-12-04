import { buildMessageCountQuery, buildMessageListQuery, MESSAGE_TABLE } from './query.js'

export { MESSAGE_TABLE }

export const MESSAGE_SUMMARY_FIELDS =
  'id, recipient, sender, subject, preview_text, received_at, is_read, is_starred'
export const MESSAGE_DETAIL_FIELDS =
  'id, recipient, sender, subject, preview_text, text_body, html_body, raw_source, headers_json, attachments_json, artifacts_json, source_available, source_truncated, parse_status, received_at, is_read, is_starred'
// Keep the schema check for raw_source while excluding its value from the D1 result.
const MESSAGE_DETAIL_FIELDS_WITHOUT_SOURCE = MESSAGE_DETAIL_FIELDS.replace(
  'raw_source',
  "CASE WHEN 0 THEN raw_source ELSE '' END AS raw_source"
)

export function escapeSqlLike(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&')
}

function buildNextMessageSelector({ recipient, senderContains, unreadOnly }) {
  const conditions = []
  const params = []

  if (recipient) {
    conditions.push('recipient = ?')
    params.push(recipient)
  }

  if (senderContains) {
    conditions.push(`sender LIKE ? ESCAPE '\\'`)
    params.push(`%${escapeSqlLike(senderContains)}%`)
  }

  if (unreadOnly) {
    conditions.push('is_read = 0')
  }

  if (!recipient && !senderContains) return null

  return {
    whereClause: `WHERE ${conditions.join(' AND ')}`,
    params,
  }
}

export function isMessagesTableMissing(error) {
  return String(error?.message || '').includes(`no such table: ${MESSAGE_TABLE}`)
}

export async function insertMessage(env, message) {
  return env.DB.prepare(
    `INSERT INTO ${MESSAGE_TABLE} (
      recipient,
      sender,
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
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      message.recipient,
      message.sender,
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

export async function consumeLatestMessageRow(env, { recipient, senderContains, unreadOnly, effect, includeSource }) {
  const selector = buildNextMessageSelector({ recipient, senderContains, unreadOnly })

  if (!selector) return null

  const fields = !includeSource
    ? MESSAGE_DETAIL_FIELDS_WITHOUT_SOURCE
    : MESSAGE_DETAIL_FIELDS
  const selection = `
    ${selector.whereClause}
    ORDER BY received_at DESC, id DESC
    LIMIT 1
  `

  if (effect === 'none') {
    return env.DB.prepare(
      `SELECT ${fields}
       FROM ${MESSAGE_TABLE}
       ${selection}`
    )
      .bind(...selector.params)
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
      .bind(...selector.params)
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
      .bind(...selector.params)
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

export async function selectMessageRecipientById(env, id) {
  return env.DB.prepare(`SELECT id, recipient FROM ${MESSAGE_TABLE} WHERE id = ?`).bind(id).first()
}

export async function selectMessageRecipientsByIds(env, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return []

  const out = await env.DB.prepare(
    `SELECT id, recipient FROM ${MESSAGE_TABLE} WHERE id IN (SELECT value FROM json_each(?))`
  )
    .bind(JSON.stringify(ids))
    .all()

  return Array.isArray(out?.results) ? out.results : []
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

async function updateMessageBooleanState(env, ids, column, value) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { meta: { changes: 0 } }
  }

  return env.DB.prepare(
    `UPDATE ${MESSAGE_TABLE} SET ${column} = ? WHERE id IN (SELECT value FROM json_each(?))`
  )
    .bind(value ? 1 : 0, JSON.stringify(ids))
    .run()
}

export async function updateMessageReadState(env, ids, readValue) {
  return updateMessageBooleanState(env, ids, 'is_read', readValue)
}

export async function updateMessageStarState(env, ids, starredValue) {
  return updateMessageBooleanState(env, ids, 'is_starred', starredValue)
}

export function readMessagePage(env, filters, page) {
  const list = buildMessageListQuery(MESSAGE_SUMMARY_FIELDS, { ...filters, ...page })
  const count = buildMessageCountQuery(filters)
  return Promise.all([
    env.DB.prepare(list.sql).bind(...list.params).all(),
    env.DB.prepare(count.sql).bind(...count.params).first(),
  ])
}
