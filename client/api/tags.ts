import { apiFetch } from './client'
import type { TagRecord } from './types'

export interface TagMutationResult {
  recipient_key?: string
  tag_ids?: number[]
}

export function listTags(token: string) {
  return apiFetch<{ tags?: TagRecord[] }>(token, '/api/admin/tags')
}

export function listRecipientDomains(token: string) {
  return apiFetch<{ domains?: string[] }>(token, '/api/admin/messages/domains')
}

export function attachRecipientTag(token: string, mailId: number, name: string) {
  return apiFetch<TagMutationResult>(token, `/api/admin/messages/${mailId}/tags`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function detachRecipientTag(token: string, mailId: number, tagId: number) {
  return apiFetch<TagMutationResult>(token, `/api/admin/messages/${mailId}/tags/${tagId}`, {
    method: 'DELETE',
  })
}

export function renameTag(token: string, tagId: number, name: string) {
  return apiFetch<TagMutationResult>(token, `/api/admin/tags/${tagId}`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })
}

export function deleteTag(token: string, tagId: number) {
  return apiFetch<TagMutationResult>(token, `/api/admin/tags/${tagId}`, {
    method: 'DELETE',
  })
}
