import { replyHeaders } from '../mail/reply-headers.js'
import { normalizeAddress, normalizeHeaders, normalizeText } from '../shared/text.js'

function parseStoredJson(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback
  try {
    const parsed = JSON.parse(value)
    return parsed == null ? fallback : parsed
  } catch (_) {
    return fallback
  }
}

function normalizeStoredArtifacts(value) {
  const parsed = parseStoredJson(value, { codes: [] })
  return {
    codes: Array.isArray(parsed?.codes) ? parsed.codes.filter((item) => typeof item === 'string') : [],
  }
}

function normalizeStoredAttachments(value) {
  const parsed = parseStoredJson(value, [])
  return Array.isArray(parsed) ? parsed : []
}

function normalizeBooleanFlag(value) {
  return Boolean(Number(value || 0))
}

export function formatMessageSummary(row) {
  if (!row || typeof row !== 'object') return null

  return {
    id: Number(row.id || 0),
    recipient: normalizeAddress(row.recipient),
    original_sender: row.original_sender ?? null,
    original_recipient: row.original_recipient ?? null,
    sender: normalizeText(row.sender) || 'Unknown',
    subject: normalizeText(row.subject) || 'No Subject',
    preview: normalizeText(row.preview_text),
    received_at: row.received_at || '',
    is_read: normalizeBooleanFlag(row.is_read),
    ...(row.tag_ids === undefined ? {} : { recipient_key: row.recipient_key, tag_ids: parseStoredJson(row.tag_ids, []) }),
  }
}

export function formatMessageDetail(row, { includeSource }) {
  const summary = formatMessageSummary(row)
  if (!summary) return null

  const sourceAvailable = normalizeBooleanFlag(row.source_available)
  const sourceTruncated = normalizeBooleanFlag(row.source_truncated)
  const headers = normalizeHeaders(parseStoredJson(row.headers_json, []))
  const attachments = normalizeStoredAttachments(row.attachments_json)

  return {
    ...summary,
    parse_status: normalizeText(row.parse_status) || 'parsed',
    source_available: sourceAvailable,
    source_truncated: sourceTruncated,
    content: {
      text: normalizeText(row.text_body),
      html: typeof row.html_body === 'string' ? row.html_body : '',
      source: includeSource && sourceAvailable ? String(row.raw_source || '') : '',
    },
    artifacts: normalizeStoredArtifacts(row.artifacts_json),
    headers: includeSource && sourceAvailable ? replyHeaders(headers, row.raw_source) : headers,
    attachments,
  }
}
