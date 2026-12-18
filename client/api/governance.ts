import { apiFetch } from './client'
import type { CleanupRule, GovernanceSettings, GovernanceStatus } from './types'

export interface CleanupRulePayload {
  name: string
  enabled: boolean
  recipient: string
  sender_contains: string
  subject_contains: string
  note: string
}

export function getGovernanceSettings(token: string, signal?: AbortSignal) {
  return apiFetch<{ settings?: GovernanceSettings }>(token, '/api/admin/governance/settings', { signal })
}

export function updateGovernanceSettings(
  token: string,
  settings: { retention_enabled: boolean; retention_days: number }
) {
  return apiFetch<{ ok?: boolean }>(token, '/api/admin/governance/settings', {
    method: 'PUT',
    body: JSON.stringify({
      retention_enabled: settings.retention_enabled ? 1 : 0,
      retention_days: Number(settings.retention_days),
    }),
  })
}

export function getGovernanceStatus(token: string, signal?: AbortSignal) {
  return apiFetch<{ status?: GovernanceStatus }>(token, '/api/admin/governance/status', { signal })
}

export function runRetentionCleanup(token: string) {
  return apiFetch<{ result?: { deleted_count?: number } }>(
    token,
    '/api/admin/governance/retention/run',
    { method: 'POST' }
  )
}

export function listCleanupRules(token: string, signal?: AbortSignal) {
  return apiFetch<{ rules?: CleanupRule[] }>(token, '/api/admin/cleanup-rules', { signal })
}

export function createCleanupRule(token: string, payload: CleanupRulePayload) {
  return apiFetch<{ rule?: CleanupRule }>(token, '/api/admin/cleanup-rules', {
    method: 'POST',
    body: JSON.stringify({ ...payload, enabled: payload.enabled ? 1 : 0 }),
  })
}

export function updateCleanupRule(token: string, id: number, payload: CleanupRulePayload) {
  return apiFetch<{ rule?: CleanupRule }>(token, `/api/admin/cleanup-rules/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...payload, enabled: payload.enabled ? 1 : 0 }),
  })
}

export function deleteCleanupRule(token: string, id: number) {
  return apiFetch<{ ok?: boolean }>(token, `/api/admin/cleanup-rules/${id}`, {
    method: 'DELETE',
  })
}

export function previewCleanupRule(
  token: string,
  matcher: { recipient: string; sender_contains: string; subject_contains: string }
) {
  return apiFetch<{ preview?: { match_count?: number } }>(
    token,
    '/api/admin/cleanup-rules/preview',
    {
      method: 'POST',
      body: JSON.stringify(matcher),
    }
  )
}

export function runCleanupRule(token: string, id: number) {
  return apiFetch<{ result?: { deleted_count?: number } }>(
    token,
    `/api/admin/cleanup-rules/${id}/run`,
    { method: 'POST' }
  )
}

export function runAllCleanupRules(token: string) {
  return apiFetch<{ result?: { deleted_count?: number } }>(
    token,
    '/api/admin/cleanup-rules/run',
    { method: 'POST' }
  )
}
