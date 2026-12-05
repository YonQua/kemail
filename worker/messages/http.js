import { formatMessageDetail, formatMessageSummary } from './presenter.js'
import { parseJsonPayload, parseBooleanFlag } from '../http/request-input.js'
import { invalidateAnalysisMemoryCache } from '../analysis/cache.js'
import { API_ROLE } from '../http/auth.js'
import { MAX_BATCH_MESSAGE_IDS } from '../shared/constants.js'
import {
  consumeLatestMessageRow,
  deleteMessageById,
  deleteMessagesByIds,
  isMessagesTableMissing,
  readMessagePage,
  selectMessageRecipientById,
  selectMessageRecipientsByIds,
  selectMessageRowById,
  updateMessageReadState,
  updateMessageStarState,
} from './store.js'
import { jsonResponse } from '../http/response.js'
import {
  buildMessagePageCursor,
  hasMessageAddressFilter,
  ORIGINAL_ADDRESS_FILTERS,
  normalizeIdList,
  parseMessageCursor,
  parseDateParam,
  parseMessageLimit,
  parseSortOrder,
} from './query.js'
import { normalizeAddress, normalizeOriginalAddress, normalizeText } from '../shared/text.js'
import { logError } from '../shared/logging.js'

function parseOriginalFilters(get) {
  const filters = {}
  for (const field of ORIGINAL_ADDRESS_FILTERS) {
    const value = get(field)
    if (value === undefined) continue
    const address = normalizeOriginalAddress(value)
    if (!address) return { errorResponse: jsonResponse({ ok: false, error: `Invalid ${field}` }, 400) }
    filters[field] = address
  }
  return { filters }
}

const MESSAGE_NEXT_EFFECTS = new Set(['none', 'mark_read', 'delete'])

function missingMessagesTableResponse() {
  return jsonResponse({ ok: false, error: 'emails 表不存在，请先执行 D1 迁移' }, 503)
}

function validateBatchIds(ids) {
  if (!ids.length) {
    return jsonResponse({ ok: false, error: 'Missing ids' }, 400)
  }

  if (ids.length > MAX_BATCH_MESSAGE_IDS) {
    return jsonResponse(
      { ok: false, error: `Too many ids (max ${MAX_BATCH_MESSAGE_IDS})` },
      400
    )
  }

  return null
}

async function parseBatchMutationPayload(request, path, actionLabel) {
  const payload = await parseJsonPayload(request, path, actionLabel)
  if (payload == null) {
    return { errorResponse: jsonResponse({ ok: false, error: 'Invalid request body' }, 400) }
  }

  const ids = normalizeIdList(payload?.ids)
  const validationError = validateBatchIds(ids)
  if (validationError) {
    return { payload, ids, errorResponse: validationError }
  }

  return { payload, ids, errorResponse: null }
}

async function parseMessagesNextPayload(request, path) {
  const payload = await parseJsonPayload(request, path, 'Message next')
  if (payload == null) {
    return { errorResponse: jsonResponse({ ok: false, error: 'Invalid request body' }, 400) }
  }

  const address = normalizeAddress(payload?.address)
  const senderContains = normalizeText(payload?.sender_contains)
  const originals = parseOriginalFilters((field) => payload[field])
  if (originals.errorResponse) return originals
  const filters = { address, sender: senderContains, ...originals.filters }
  if (!hasMessageAddressFilter(filters)) {
    return {
      errorResponse: jsonResponse(
        { ok: false, error: 'Missing selector: address, sender_contains, original_sender or original_recipient required' },
        400
      ),
    }
  }

  const unreadOnly = parseBooleanFlag(payload?.unread_only, true)
  if (unreadOnly == null) {
    return { errorResponse: jsonResponse({ ok: false, error: 'Invalid unread_only' }, 400) }
  }

  const includeSource = parseBooleanFlag(payload?.include_source, false)
  if (includeSource == null) {
    return { errorResponse: jsonResponse({ ok: false, error: 'Invalid include_source' }, 400) }
  }

  const effect = normalizeText(payload?.effect || 'none').toLowerCase()
  if (!MESSAGE_NEXT_EFFECTS.has(effect)) {
    return { errorResponse: jsonResponse({ ok: false, error: 'Invalid effect' }, 400) }
  }

  return {
    filters: { ...filters, unread: unreadOnly },
    includeSource,
    effect,
    errorResponse: null,
  }
}

export async function handleMessagesNextRequest({ request, env, url, role }) {
  const path = url.pathname
  const { filters, includeSource, effect, errorResponse } =
    await parseMessagesNextPayload(request, path)
  if (errorResponse) return errorResponse

  if ((includeSource && role !== API_ROLE.ADMIN) ||
      (effect !== 'none' && role !== API_ROLE.ADMIN && role !== API_ROLE.CONSUME)) {
    return jsonResponse({ ok: false, error: 'Forbidden' }, 403)
  }

  try {
    const row = await consumeLatestMessageRow(env, {
      filters,
      effect,
      includeSource,
    })
    if (!row) {
      return jsonResponse({ ok: true, message: null })
    }

    if (effect !== 'none') {
      invalidateAnalysisMemoryCache()
    }

    return jsonResponse({
      ok: true,
      message: formatMessageDetail(row, { includeSource }),
    })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Message next failed', error, {
      path,
      address: filters.address,
      senderContains: filters.sender,
      unreadOnly: filters.unread,
      includeSource,
      effect,
    })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAdminMessageListRequest({ env, url, role }) {
  const path = url.pathname
  const originals = parseOriginalFilters((field) => url.searchParams.get(field) ?? undefined)
  if (originals.errorResponse) return originals.errorResponse
  const address = normalizeAddress(url.searchParams.get('address'))
  const sender = normalizeText(url.searchParams.get('sender'))
  const subject = normalizeText(url.searchParams.get('subject'))
  const query = normalizeText(url.searchParams.get('q'))
  const unread = parseBooleanFlag(url.searchParams.get('unread'), false)
  if (unread == null) {
    return jsonResponse({ ok: false, error: 'Invalid unread' }, 400)
  }
  const starred = parseBooleanFlag(url.searchParams.get('starred'), false)
  if (starred == null) {
    return jsonResponse({ ok: false, error: 'Invalid starred' }, 400)
  }
  const start = parseDateParam(url.searchParams.get('start'))
  const end = parseDateParam(url.searchParams.get('end'))
  const cursor = parseMessageCursor(url.searchParams.get('cursor'))
  const sortOrder = parseSortOrder(url.searchParams.get('sort'))
  const pageSize = parseMessageLimit(url.searchParams.get('limit'))

  try {
    const filters = { address, ...originals.filters, sender, subject, query, unread, starred, start, end }
    const [out, totalRow] = await readMessagePage(env, filters, {
      cursor,
      sortOrder,
      limit: pageSize + 1,
    })

    const rows = Array.isArray(out?.results) ? out.results : []
    const hasMore = rows.length > pageSize
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows
    const messages = pageRows.map(formatMessageSummary).filter(Boolean)
    const totalCount = Number(totalRow?.total || 0)
    const nextCursor = hasMore ? buildMessagePageCursor(pageRows[pageRows.length - 1]) : ''

    return jsonResponse({
      ok: true,
      messages,
      page_info: {
        count: messages.length,
        total_count: totalCount,
        has_more: hasMore,
        next_cursor: nextCursor,
      },
      permissions: {
        admin: role === API_ROLE.ADMIN,
      },
    })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message list query failed', error, {
      path,
      address,
      sender,
      subject,
      query,
      unread,
      starred,
      start,
      end,
      cursor: cursor ? `${cursor.receivedAt}|${cursor.id}` : '',
      sortOrder,
      limit: pageSize,
    })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function getAdminMessage({ env, params, url, role }) {
  const id = params.id
  const path = url.pathname
  try {
    const includeSource = role === API_ROLE.ADMIN
    const row = await selectMessageRowById(env, id, { includeSource })
    if (!row) return jsonResponse({ ok: false, error: 'Not found' }, 404)
    return jsonResponse({ ok: true, message: formatMessageDetail(row, { includeSource }) })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message detail query failed', error, { path, id })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function deleteAdminMessage({ env, params, url }) {
  const id = params.id
  const path = url.pathname
  try {
    const existing = await selectMessageRecipientById(env, id)
    if (!existing) return jsonResponse({ ok: false, error: 'Not found' }, 404)

    await deleteMessageById(env, id)
    invalidateAnalysisMemoryCache()
    return jsonResponse({ ok: true, deleted: String(id) })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message delete failed', error, { path, id })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAdminMessageBatchDeleteRequest({ request, env, url }) {
  const path = url.pathname
  const { ids, errorResponse } = await parseBatchMutationPayload(
    request,
    path,
    'Admin message batch delete'
  )
  if (errorResponse) return errorResponse

  try {
    const rows = await selectMessageRecipientsByIds(env, ids)
    const existingIds = new Set(rows.map((row) => Number(row.id)))

    if (rows.length > 0) {
      await deleteMessagesByIds(env, ids)
      invalidateAnalysisMemoryCache()
    }

    const deleted = ids.filter((id) => existingIds.has(id)).map((id) => String(id))
    const missing = ids.filter((id) => !existingIds.has(id)).map((id) => String(id))

    return jsonResponse({
      ok: true,
      deleted,
      missing,
      deleted_count: deleted.length,
    })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message batch delete failed', error, { path, ids: ids.join(',') })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAdminMessageReadRequest({ request, env, url }) {
  const path = url.pathname
  const { payload, ids, errorResponse } = await parseBatchMutationPayload(
    request,
    path,
    'Admin message read'
  )
  if (errorResponse) return errorResponse

  const readValue = parseBooleanFlag(payload?.read, true)
  if (readValue == null) {
    return jsonResponse({ ok: false, error: 'Invalid read' }, 400)
  }

  try {
    const result = await updateMessageReadState(env, ids, readValue)
    invalidateAnalysisMemoryCache()
    return jsonResponse({ ok: true, updated: result?.meta?.changes || 0 })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message read update failed', error, { path, ids: ids.join(',') })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAdminMessageStarRequest({ request, env, url }) {
  const path = url.pathname
  const { payload, ids, errorResponse } = await parseBatchMutationPayload(
    request,
    path,
    'Admin message star'
  )
  if (errorResponse) return errorResponse

  const starredValue = parseBooleanFlag(payload?.starred, true)
  if (starredValue == null) {
    return jsonResponse({ ok: false, error: 'Invalid starred' }, 400)
  }

  try {
    const result = await updateMessageStarState(env, ids, starredValue)
    invalidateAnalysisMemoryCache()
    return jsonResponse({ ok: true, updated: result?.meta?.changes || 0 })
  } catch (error) {
    if (isMessagesTableMissing(error)) {
      return missingMessagesTableResponse()
    }
    logError('Admin message star update failed', error, { path, ids: ids.join(',') })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}
