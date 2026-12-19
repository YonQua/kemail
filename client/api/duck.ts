import { apiFetch, ApiError } from './client'
import type { GeneratedMailbox } from './types'

export interface DuckAccount {
  duck_address: string
  revision: number
  enabled: boolean
  token_status: 'valid' | 'invalid' | 'unchecked' | 'missing'
  checked_at: string | null
  daily_limit: number
  removed_at: string | null
  rate_limited_until?: string | null
}

export interface AccountUsage extends DuckAccount {
  issued_today: number
  occupied_today: number
  remaining_today: number
  review_count: number
  alias_count: number
  generation_count: number
  can_issue: boolean
}

export interface DuckOperation {
  operation_id: string
  duck_address: string
  status: 'pending' | 'unknown' | 'succeeded' | 'imported' | 'failed' | 'unrecoverable'
  address: string | null
  created_at: string
  code: string | null
  evidence_ref: string | null
  unread_count?: number
  last_received_at?: string | null
}

export interface HistoryQuery {
  view: 'aliases' | 'log' | 'review' | 'all'
  duck_address?: string
  query?: string
  status?: DuckOperation['status']
  day?: string
  cursor?: string
}

export function issueDuckMailbox(token: string, requestId: string) {
  return apiFetch<{ mailbox: GeneratedMailbox }>(token, '/api/mailboxes', {
    method: 'POST',
    headers: { 'Idempotency-Key': requestId },
    body: JSON.stringify({ domain: 'duck.com' }),
    signal: AbortSignal.timeout(60000),
  })
}

export interface DuckIssue {
  operation_id: string
  duck_address: string
  mailbox: GeneratedMailbox
}

interface AccountInput {
  duck_address: string
  revision?: number
  restore?: boolean
  enabled: boolean
  daily_limit: number
  DUCK_TOKEN?: string
}

interface Conclusion {
  operation_id: string
  outcome: 'succeeded' | 'failed' | 'unrecoverable'
  evidence_ref: string
  address?: string
}

export function duckApi(token: string) {
  function post<T>(action: string, body: object, signal?: AbortSignal) {
    return apiFetch<T>(token, '/api/admin/duck/' + action, { method: 'POST', body: JSON.stringify(body), signal })
  }
  return {
    accounts: (signal?: AbortSignal) => post<{ accounts: AccountUsage[] }>('list-accounts', {}, signal),
    save: (input: AccountInput) => post<{ account: DuckAccount }>('save-account', input),
    check: (duck_address: string) => post<{ account: DuckAccount }>('check-token', { duck_address }),
    remove: ({ duck_address, revision }: DuckAccount) =>
      post<{ account: DuckAccount }>('remove-account', { duck_address, revision }),
    issue: (request_id: string, duck_address?: string) => post<DuckIssue>('issue-alias', { request_id, duck_address }, AbortSignal.timeout(60000)),
    history: (input: HistoryQuery, signal?: AbortSignal) =>
      post<{ history: DuckOperation[]; next_cursor: string | null }>('list-history', input, signal),
    operation: (operation_id: string) => post<{ operation: DuckOperation }>('get-operation', { operation_id }),
    reconcile: (input: Conclusion) => post<{ operation: DuckOperation }>('reconcile-operation', input),
    alias: ({ duck_address, operation_id }: DuckOperation, active?: boolean) =>
      post<{ address: string; active: boolean }>(active === undefined ? 'get-alias-status' : 'set-alias-active',
        { duck_address, operation_id, active }),
  }
}

export type DuckApi = ReturnType<typeof duckApi>

const errors: Record<string, string> = {
  INVALID_INPUT: '请检查填写的地址和参数',
  ACCOUNT_NOT_FOUND: '未找到该账号',
  ALIAS_NOT_FOUND: '未找到该账号的别名',
  UPSTREAM_RATE_LIMITED: 'DuckDuckGo 已限制请求，请稍后再试',
  UPSTREAM_ERROR: 'DuckDuckGo 暂时无法确认结果',
  TOKEN_INVALID: '令牌无效，请检查地址和令牌',
  NO_ELIGIBLE_ACCOUNT: '暂无可用账号，请检查是否允许生成别名、令牌是否有效',
  DAILY_LIMIT_REACHED: '今日生成额度已用完',
  OPERATION_CONFLICT: '记录不存在或已变更，请刷新后检查账号或生成日志',
  RESULT_UNKNOWN: '未收到新地址，Duck 可能已生成别名。请勿重复提交。',
  PERSISTENCE_FAILED: '无法确认是否保存成功，请刷新后查看记录',
}

export function duckError(error: unknown) {
  if (error instanceof ApiError) return errors[error.code] || error.message
  return '网络异常，请刷新核对结果'
}

export function shouldRetryDuckIssue(error: unknown, retrying: boolean): boolean {
  if (!(error instanceof ApiError)) return true
  if (error.code === 'RESULT_UNKNOWN' || error.operationStatus === 'failed') return false
  return error.status >= 500 ||
    (error.code === 'OPERATION_CONFLICT' && Boolean(error.operationId)) ||
    (retrying && error.status === 429 && error.retryAfterSeconds > 0)
}
