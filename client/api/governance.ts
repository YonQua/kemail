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

interface CleanupResult {
  skipped?: boolean
  deleted_count: number
  error?: string
  errors?: string[]
}

function runCleanup(token: string, path: string, expected: unknown[]) {
  return apiFetch<{ result: CleanupResult }>(token, '/api/admin/' + path, {
    method: 'POST', body: JSON.stringify({ expected }),
  })
}

export function runRetentionCleanup(token: string, settings: GovernanceSettings) {
  return runCleanup(token, 'governance/retention/run', [settings])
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

function ruleConfig({ id, name, enabled, recipient, sender_contains, subject_contains }: CleanupRule) {
  return { id, name, enabled, recipient, sender_contains, subject_contains }
}

export function runCleanupRule(token: string, rule: CleanupRule) {
  return runCleanup(token, `cleanup-rules/${rule.id}/run`, [ruleConfig(rule)])
}

export function runAllCleanupRules(token: string, rules: CleanupRule[]) {
  return runCleanup(token, 'cleanup-rules/run', rules.filter(rule => rule.enabled).map(ruleConfig))
}

export interface AuditSummary {
  today: string
  todayTotal: number
  end: string
  max_id: number
  discrepancies: { day: string, difference: number }[]
  day: string
  started: string
  total: number
  missing: number
  rules: Record<number, number>
  sources: Record<string, number>
}

export type Filters = Record<string, string>
export type AuditView = { type: 'overview' } | { type: 'runs' | 'deletions', filters: Filters }

interface AuditBase {
  source: 'rule' | 'retention' | 'single' | 'batch' | 'consume'
  actor_role: 'admin' | 'system' | 'consume'
  rule_id: number | null
  rule_name: string | null
}

export interface CleanupRun extends AuditBase {
  id: string
  source: 'rule' | 'retention'
  group_id: string
  started_at: string
  finished_at: string | null
  status: 'running' | 'failed' | 'success' | 'partial' | 'skipped' | 'interrupted'
  match_count: number | null
  deleted_count: number
  error: string | null
}

export interface DeletionEvent extends AuditBase {
  id: number
  run_id: string | null
  message_id: number
  sender: string | null
  recipient: string | null
  received_at: string
  deleted_at: string
}

export function auditSummary(token: string, days: number, signal: AbortSignal) {
  return apiFetch<AuditSummary>(token, '/api/admin/governance/deletion-summary?days=' + days, { signal })
}

type Page<T> = { items: T[], cursor: string | null }

export function listRuns(token: string, filters: Filters, signal: AbortSignal) {
  return apiFetch<Page<CleanupRun>>(token, '/api/admin/governance/runs?' + new URLSearchParams(filters), { signal })
}

export function listDeletions(token: string, filters: Filters, signal: AbortSignal) {
  const q = filters.q?.trim()
  const query: Record<string, string | undefined> = { ...filters, q: q || undefined }
  if (q && /^\d+$/.test(q)) {
    const id = Number(q)
    if (!Number.isSafeInteger(id) || id < 1) return Promise.reject(new Error('无效邮件 ID'))
    query.message_id = String(id)
    query.q = undefined
  }
  return apiFetch<Page<DeletionEvent>>(token, '/api/admin/governance/deletions', {
    signal, method: 'POST', body: JSON.stringify(query),
  })
}
