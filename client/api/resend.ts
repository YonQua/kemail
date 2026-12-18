import { apiFetch, ApiError } from './client'

export interface Account {
  id: string
  revision: string
  name: string
  key_suffix: string
  enabled: boolean
  domains: string[]
  checked_at: string
  synced_at?: string
  sync_error?: string
  owned: string[]
  paused: string[]
  inventory: Record<string, { status: string }>
}

export interface Settings {
  unsupported?: string[]
  limit: number
  accounts: Account[]
  domains: string[]
}

const path = '/api/admin/resend/accounts'

export const listAccounts = (token: string, signal: AbortSignal, includeRejected = false) =>
  apiFetch<Settings>(token, includeRejected ? path + '?includeRejected=1' : path, { signal })

export function syncAccounts(token: string, signal: AbortSignal) {
  return apiFetch<Settings>(token, path, { method: 'POST', signal, body: JSON.stringify({ action: 'sync' }) })
}

export function changeDomain(token: string, { id, revision }: Account, domain: string, paused?: boolean) {
  return apiFetch<{ status?: string; conflict?: string }>(token, path, {
    method: 'POST',
    body: JSON.stringify({ id, revision, domain, paused, action: paused === undefined ? 'configure' : 'pause' }),
  })
}

export function saveAccount(token: string, account: Account | null, data: FormData) {
  return apiFetch(token, path, {
    method: 'POST',
    body: JSON.stringify({
      id: account?.id,
      revision: account?.revision,
      name: data.get('name'),
      key: String(data.get('key')).trim() || undefined,
      enabled: data.has('enabled'),
    }),
  })
}

export function disableAccount(token: string, { id, revision }: Account) {
  return apiFetch(token, path, { method: 'POST', body: JSON.stringify({ action: 'disable', id, revision }) })
}

export function removeAccount(token: string, { id, revision }: Account) {
  return apiFetch(token, path, { method: 'DELETE', body: JSON.stringify({ id, revision }) })
}

const errors: Record<string, string> = {
  SYNC_BUSY: '有其他同步或配置正在进行，请稍后刷新。',
  SYNC_INCOMPLETE: '账号已停用或同步不完整，请检查账号后重试。',
  SAVE_KEY_FIRST: '请先保存账号和 Key。',
  KEY_NOT_CONFIGURED: '请先配置 Worker Secret RESEND_ENCRYPTION_KEY。',
  MIGRATION_REQUIRED: '请按 README 核对 D1 初始化或升级步骤',
  INVALID_INPUT: '请检查账号名称和 API Key 格式。',
  UNAUTHORIZED: '请检查 Resend Key 是否有效，并确认它具有域名管理权限。',
  DNS_FAILED: 'Cloudflare 未确认 DNS 操作结果，请重新核对记录。',
  UNSUPPORTED_DNS: '解析格式不支持自动配置，请在 Resend 控制台检查。',
  SENDING_DISABLED: '请先在 Resend 开启该域名的发信功能。',
  PUBLIC_DOMAIN: 'Resend 不接受免费公共域名，请改用自有域名。现有收信不受影响。',
  DOMAIN_EXISTS: '域名已存在或已被使用，请核对所属团队。',
  DOMAIN_REJECTED: 'Resend 不接受该域名，请核对域名及注册限制。',
  TEAM_LIMIT: 'Resend 提示团队域名额度已满。',
  REQUEST_REJECTED: '请求被拒绝，请在 Resend → Logs 查看该次请求的具体原因。',
  RESULT_UNKNOWN: '请求结果未知，请先检查域名状态。',
  FORBIDDEN: '请检查 Key 是否有效并具有读取域名的权限。',
  RATE_LIMITED: 'Resend 请求过于频繁，请稍后再试。',
  DOMAIN_NOT_VERIFIED: '所选域名未全部通过该 Resend 账号的验证，请检查域名验证状态。',
  DOMAIN_BOUND: '域名已绑定到其他账号，请刷新后检查。',
  DOMAIN_INACTIVE: '所选域名已不在可用域名池中，请刷新后重试。',
  STALE_ACCOUNT: '账号已变更，请关闭弹窗并刷新。',
  NAME_TAKEN: '账号名称已存在。',
  UPSTREAM_ERROR: '无法读取 Resend 域名，请稍后再试。',
}

export function resendError(error: unknown, details = true) {
  const fallback = '操作未完成，请刷新后检查发信设置。'
  if (!(error instanceof ApiError)) return fallback
  if (error.code === 'DNS_FAILED' && error.stage) {
    const action = error.stage === 'dns_write' ? '写入' : '读取'
    const status = error.upstreamStatus ? `（HTTP ${error.upstreamStatus}）` : ''
    const hint = error.upstreamStatus === 403 ? '，请检查区域授权和 DNS 权限' : ''
    const summary = `Cloudflare ${action} DNS 失败${status}${hint}。`
    return details && error.upstreamMessage ? summary + '\n' + error.upstreamMessage : summary
  }
  if (!details) return errors[error.code] || fallback
  const stages: Record<string, string> = { lookup: '查询域名', create: '注册域名', verify: '提交验证' }
  const stage = error.stage && stages[error.stage]
  const reason = error.upstreamMessage ? `\nResend 原文 · ${error.upstreamMessage}` : ''
  return (
    (stage ? `Resend ${stage}失败（HTTP ${error.upstreamStatus}）。` : '') +
    (errors[error.code] || fallback) +
    reason
  )
}
