import { apiFetch } from './client'
import type { GeneratedMailbox, ManagedDomain } from './types'

export function listManagedDomains(token: string, signal?: AbortSignal) {
  return apiFetch<{ domains?: ManagedDomain[] }>(token, '/api/admin/domains', { signal })
}

export function syncManagedDomains(token: string) {
  return apiFetch<{ domains?: ManagedDomain[]; synced_count?: number }>(
    token,
    '/api/admin/domains/sync',
    { method: 'POST' }
  )
}

export function updateDomainPolicy(
  token: string,
  zoneId: string,
  payload: { issuable_enabled: 0 | 1; note: string }
) {
  return apiFetch<{ domain?: ManagedDomain }>(
    token,
    `/api/admin/domains/${encodeURIComponent(zoneId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  )
}

export function batchUpdateDomainPolicy(
  token: string,
  zoneIds: string[],
  issuableEnabled: 0 | 1
) {
  return apiFetch<{ ok?: boolean }>(token, '/api/admin/domains/batch', {
    method: 'POST',
    body: JSON.stringify({ zone_ids: zoneIds, issuable_enabled: issuableEnabled }),
  })
}

export function listIssuableDomains(token: string, signal: AbortSignal) {
  return apiFetch<{ domains: string[] }>(token, '/api/domains', { signal })
}

export function createMailbox(token: string, domain: string) {
  return apiFetch<{ mailbox?: GeneratedMailbox }>(token, '/api/mailboxes', {
    method: 'POST',
    body: JSON.stringify(domain ? { domain } : {}),
  })
}
