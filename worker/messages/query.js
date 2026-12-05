import { DEFAULT_MESSAGE_LIMIT, MAX_MESSAGE_LIMIT } from '../shared/constants.js'
import { normalizeText } from '../shared/text.js'

export const MESSAGE_TABLE = 'emails'
export const RECIPIENT_TAG_IDS = '(SELECT json_group_array(tag_id) FROM recipient_tags WHERE recipient_tags.recipient_key = emails.recipient_key) AS tag_ids'

export function parseMessageLimit(rawValue) {
  const parsed = parseInt(rawValue || '', 10)
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_MESSAGE_LIMIT
  return Math.min(parsed, MAX_MESSAGE_LIMIT)
}

export function parseMessageCursor(rawValue) {
  const text = normalizeText(rawValue)
  if (!text) return null

  const parts = text.split('|')
  if (parts.length !== 2) return null

  const receivedAt = new Date(parts[0])
  const id = parseInt(parts[1] || '', 10)
  if (Number.isNaN(receivedAt.getTime()) || !Number.isFinite(id) || id < 1) {
    return null
  }

  return {
    receivedAt: receivedAt.toISOString(),
    id,
  }
}

export function parseSortOrder(rawValue) {
  return rawValue === 'asc' ? 'ASC' : 'DESC'
}

export function parseDateParam(rawValue) {
  const text = normalizeText(rawValue)
  if (!text) return ''
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString()
}

// D1 caps LIKE patterns at 50 bytes. Columns are supplied by the query builders.
export function messageContains(column) {
  return `instr(lower(${column}), lower(?)) > 0`
}

export const ORIGINAL_ADDRESS_FILTERS = ['original_sender', 'original_recipient']

export function hasMessageAddressFilter(filters) {
  return Boolean(filters.address || filters.sender || filters.from || filters.to || ORIGINAL_ADDRESS_FILTERS.some((field) => filters[field]))
}

export function buildMessageFilterConditions(options) {
  const { address, sender, from, to, subject, query, start, end, unread, tagId, recipientDomain } = options
  const conditions = []
  const params = []

  if (address) {
    conditions.push('recipient = ?')
    params.push(address)
  }

  for (const field of ORIGINAL_ADDRESS_FILTERS) {
    if (options[field]) {
      conditions.push(`${field} = ?`)
      params.push(options[field])
    }
  }

  if (sender) {
    conditions.push(messageContains('sender'))
    params.push(sender)
  }

  if (from) {
    conditions.push("instr(lower(COALESCE(NULLIF(original_sender, ''), sender)), lower(?)) > 0")
    params.push(from)
  }

  if (to) {
    conditions.push("recipient_key = lower(?)")
    params.push(to)
  }

  if (subject) {
    conditions.push(messageContains('subject'))
    params.push(subject)
  }

  if (query) {
    const keywordConditions = ['sender', 'subject', 'recipient', ...ORIGINAL_ADDRESS_FILTERS].map(messageContains)
    conditions.push(`(${keywordConditions.join(' OR ')})`)
    params.push(...keywordConditions.map(() => query))
  }

  if (unread) {
    conditions.push('is_read = 0')
  }

  if (tagId) {
    conditions.push('recipient_key IN (SELECT recipient_key FROM recipient_tags WHERE tag_id = ?)')
    params.push(tagId)
  }

  if (recipientDomain) {
    conditions.push('recipient_domain = ?')
    params.push(recipientDomain)
  }

  if (start) {
    conditions.push('received_at >= ?')
    params.push(start)
  }

  if (end) {
    conditions.push('received_at <= ?')
    params.push(end)
  }

  return { conditions, params }
}

function buildCursorCondition(options, conditions, params) {
  const { cursor, sortOrder } = options
  if (!cursor) return

  if (sortOrder === 'ASC') {
    conditions.push('(received_at > ? OR (received_at = ? AND id > ?))')
  } else {
    conditions.push('(received_at < ? OR (received_at = ? AND id < ?))')
  }

  params.push(cursor.receivedAt, cursor.receivedAt, cursor.id)
}

export function buildMessageListQuery(fields, options) {
  const { sortOrder, limit } = options
  const { conditions, params } = buildMessageFilterConditions(options)
  buildCursorCondition(options, conditions, params)
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const sql = `SELECT ${fields} FROM ${MESSAGE_TABLE} ${whereClause} ORDER BY received_at ${sortOrder}, id ${sortOrder} LIMIT ?`
  params.push(limit)
  return { sql, params }
}

export function buildMessageCountQuery(options) {
  const { conditions, params } = buildMessageFilterConditions(options)
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return {
    sql: `SELECT COUNT(*) as total FROM ${MESSAGE_TABLE} ${whereClause}`,
    params,
  }
}

export function buildMessagePageCursor(row) {
  if (!row || typeof row !== 'object') return ''
  const receivedAt = normalizeText(row.received_at)
  const id = parseInt(String(row.id || ''), 10)
  if (!receivedAt || !Number.isFinite(id) || id < 1) return ''
  return `${receivedAt}|${id}`
}

export function normalizeIdList(value) {
  if (!Array.isArray(value)) return []
  const ids = value
    .map((item) => parseInt(String(item || ''), 10))
    .filter((num) => Number.isFinite(num) && num > 0)
  return Array.from(new Set(ids))
}
