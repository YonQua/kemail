import { apiFetch, ApiError } from './client'

export interface Draft {
  id: string
  revision: number
  sender: string
  recipient: string
  subject: string
  body: string
  html_body?: string | null
  replying?: boolean
  reply_id?: string
}

export interface Receipt {
  status: string
  failure?: string
}

export type Message = Draft & Receipt & { updated_at: string; provider_id?: string }
export type Summary = Omit<Message, 'body' | 'html_body' | 'reply_id'>
const path = '/api/admin/outbound'

export type SentQuery = Partial<Record<'q' | 'sort' | 'domain' | 'status' | 'from' | 'to' | 'start' | 'end', string>>
export type SentPage = { messages: (Summary & { preview: string })[]; next_cursor: string | null; more: boolean }

export function listOutbound(token: string, query: SentQuery, cursor: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({ folder: 'sent', ...query })
  if (cursor) params.set('cursor', cursor)
  return apiFetch<SentPage>(token, path + '?' + params, { signal })
}

export function sentDomains(token: string, signal: AbortSignal) {
  return apiFetch<{ domains: string[] }>(token, path + '?folder=sent&view=domains', { signal })
}

export function getOutbound(token: string, id: string, signal: AbortSignal) {
  return apiFetch<{ message: Message }>(token, path + '?id=' + encodeURIComponent(id), { signal })
}

export function sendMessage(token: string, { replying: _replying, ...message }: Draft) {
  return apiFetch<Receipt>(token, path, {
    method: 'POST', body: JSON.stringify({ ...message, action: 'deliver' }),
  })
}

export function checkDelivery(token: string, { id, revision }: Summary, signal: AbortSignal) {
  return apiFetch<Receipt>(token, path, {
    method: 'POST', signal, body: JSON.stringify({ id, revision, action: 'status' }),
  })
}

const labels: Record<string, string> = {
  accepted: '已受理', sending: '发送中，待确认', sent: '已发出', delivered: '已送达',
  failed: '发送失败', unknown: '结果未知，请勿重复发送', bounced: '已退信', complained: '已投诉',
  delivery_delayed: '投递延迟', opened: '已打开', clicked: '已点击', suppressed: '已抑制',
  INVALID_INPUT: '请检查邮件格式及正文长度（最多 10 万字符）',
  INVALID_MESSAGE: '请检查发件人、收件人、主题和正文', SENDER_UNAVAILABLE: '请检查发信账号和域名绑定',
  MESSAGE_CHANGED: '发送记录已存在或发信配置已变更，请检查已发送', MIGRATION_REQUIRED: '请按 README 核对 D1 初始化或升级步骤',
  RATE_LIMITED: '请求过于频繁', FORBIDDEN: 'Key 权限不足或域名未验证', UNAUTHORIZED: 'Key 无效',
  REQUEST_REJECTED: '服务商拒绝了请求', RESULT_UNKNOWN: '结果未知，请先核对发信记录',
}

export function receiptLabel({ status, failure }: Receipt) {
  return (labels[status] ?? status) + (failure && status === 'failed' ? ' · ' + (labels[failure] ?? failure) : '')
}

export function outboundError(e: unknown) {
  return (e instanceof ApiError && labels[e.code]) || '操作未完成，请刷新后核对记录'
}

export const mailbox = /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i

export function canSendFrom(address: string, domains: string[]) {
  return mailbox.test(address) && domains.includes(address.split('@')[1].toLowerCase())
}
