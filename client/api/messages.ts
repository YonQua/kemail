import { apiFetch } from './client'
import type { MailDetail, MailListResponse } from './types'

export function listMessages(
  token: string,
  queryPath: string,
  options?: { signal?: AbortSignal }
) {
  return apiFetch<MailListResponse>(token, queryPath, options)
}

export function getMessageDetail(
  token: string,
  id: number,
  options?: { signal?: AbortSignal }
) {
  return apiFetch<{ message?: MailDetail }>(token, `/api/admin/messages/${id}`, options)
}

export function deleteMessage(token: string, id: number) {
  return apiFetch<{ ok?: boolean }>(token, `/api/admin/messages/${id}`, { method: 'DELETE' })
}

export function batchDeleteMessages(token: string, ids: number[]) {
  return apiFetch<{ deleted_count?: number }>(token, '/api/admin/messages/delete', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

export function markMessagesRead(
  token: string,
  ids: number[],
  options: { read?: 0 | 1; keepalive?: boolean } = {}
) {
  return apiFetch<{ updated_count?: number }>(token, '/api/admin/messages/read', {
    method: 'PUT',
    body: JSON.stringify({ ids, read: options.read ?? 1 }),
    keepalive: options.keepalive ?? false,
  })
}

export function issueInboxPushTicket(token: string, options?: { signal?: AbortSignal }) {
  return apiFetch<{ ticket: string }>(token, '/api/admin/inbox/push-ticket', {
    method: 'POST',
    signal: options?.signal,
  })
}
