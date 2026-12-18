const AUTH_STORAGE_VERSION = 1
const AUTH_SESSION_KEY = 'kemail.console.auth.session'

export class ApiError extends Error {
  status: number
  code: string
  retryAfterSeconds: number
  stage?: string
  upstreamStatus?: number
  upstreamMessage?: string
  operationStatus: string | null = null
  operationId: string | null

  constructor(message: string, status: number, code = '', retryAfterSeconds = 0, operationId: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.operationId = operationId
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function isCredentialRejectedError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) return true
    const message = error.message.trim()
    return message === 'Unauthorized' || message === 'Admin access required'
  }
  return false
}

export function readStoredAuthToken(): string {
  try {
    const raw = window.sessionStorage.getItem(AUTH_SESSION_KEY)
    if (!raw) return ''
    const parsed = JSON.parse(raw) as { version?: number; token?: unknown }
    if (parsed?.version !== AUTH_STORAGE_VERSION) return ''
    return String(parsed.token || '').trim()
  } catch {
    return ''
  }
}

export function persistStoredAuthToken(token: string): void {
  try {
    window.sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ version: AUTH_STORAGE_VERSION, token }))
  } catch {
    // Continue with the in-memory session if storage is unavailable.
    clearStoredAuthToken()
  }
}

export function clearStoredAuthToken(): void {
  try {
    window.sessionStorage.removeItem(AUTH_SESSION_KEY)
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export async function apiFetch<T = Record<string, unknown>>(
  token: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers)
  if (!headers.has('Content-Type') && options.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const response = await fetch(`${window.location.origin}${path}`, {
    ...options,
    headers,
  })
  const text = await response.text()
  let data: Record<string, unknown> | null = null
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null
  } catch {
    data = null
  }

  if (!response.ok) {
    const message =
      (data && String(data.error || data.message || '')) ||
      text ||
      `Server Error: ${response.status}`
    const error = new ApiError(
      message,
      response.status,
      String(data?.code || ''),
      Number(response.headers.get('Retry-After') || 0),
      typeof data?.operation_id === 'string' ? data.operation_id : null
    )
    error.operationStatus = typeof data?.status === 'string' ? data.status : null
    if (typeof data?.stage === 'string' && typeof data.upstreamStatus === 'number') {
      error.stage = data.stage
      error.upstreamStatus = data.upstreamStatus
      if (typeof data.upstreamMessage === 'string') error.upstreamMessage = data.upstreamMessage
    }
    throw error
  }

  return (data || {}) as T
}

export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(textarea)
  if (!ok) throw new Error('copy_failed')
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDateShort(ds?: string): string {
  if (!ds) return '-'
  const d = new Date(ds)
  if (Number.isNaN(d.getTime())) return '-'
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function formatDateFull(ds?: string): string {
  if (!ds) return '-'
  const d = new Date(ds)
  if (Number.isNaN(d.getTime())) return '-'
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

export function formatBytes(bytes = 0): string {
  if (!bytes) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`
}

export function extractDisplayName(sender?: string): string {
  if (!sender) return '-'
  const match = sender.match(/^"?([^"]+)"?\s*<.*>$/) || sender.match(/^([^<]+)<.*>$/)
  return match ? match[1].trim() : sender.split('@')[0]
}

export function extractEmailAddress(value?: string): string {
  const text = String(value || '').trim()
  return text.match(/<([^<>]+)>/)?.[1]?.trim() || text
}
