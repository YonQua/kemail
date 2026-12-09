const AUTH_STORAGE_VERSION = 1
const AUTH_STORAGE_KEYS = {
  session: 'kemail.console.auth.session',
  persistent: 'kemail.console.auth.persistent',
} as const

export class ApiError extends Error {
  status: number
  code: string
  retryAfterSeconds: number

  constructor(message: string, status: number, code = '', retryAfterSeconds = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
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

function parseStoredPayload(raw: string | null): string {
  if (!raw || !raw.trim()) return ''
  try {
    const parsed = JSON.parse(raw) as { version?: number; token?: unknown }
    if (parsed?.version !== AUTH_STORAGE_VERSION) return ''
    return String(parsed.token || '').trim()
  } catch {
    return ''
  }
}

export function readStoredAuthToken(): { token: string; remember: boolean } | null {
  try {
    const sessionToken = parseStoredPayload(window.sessionStorage.getItem(AUTH_STORAGE_KEYS.session))
    const persistentToken = parseStoredPayload(window.localStorage.getItem(AUTH_STORAGE_KEYS.persistent))
    if (sessionToken) {
      return { token: sessionToken, remember: sessionToken === persistentToken }
    }
    if (persistentToken) {
      return { token: persistentToken, remember: true }
    }
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
  return null
}

export function persistStoredAuthToken(token: string, remember: boolean): void {
  clearStoredAuthTokens()
  const normalized = token.trim()
  if (!normalized) return
  const payload = JSON.stringify({ version: AUTH_STORAGE_VERSION, token: normalized })
  try {
    window.sessionStorage.setItem(AUTH_STORAGE_KEYS.session, payload)
    if (remember) {
      window.localStorage.setItem(AUTH_STORAGE_KEYS.persistent, payload)
    }
  } catch {
    // Ignore quota or privacy mode errors.
  }
}

export function clearStoredAuthTokens(): void {
  try {
    window.sessionStorage.removeItem(AUTH_STORAGE_KEYS.session)
    window.localStorage.removeItem(AUTH_STORAGE_KEYS.persistent)
  } catch {
    // Ignore storage errors.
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
    throw new ApiError(
      message,
      response.status,
      String(data?.code || ''),
      Number(response.headers.get('Retry-After') || 0)
    )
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

export function formatDateShort(ds?: string): string {
  if (!ds) return '-'
  const d = new Date(ds)
  if (Number.isNaN(d.getTime())) return '-'
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

export function formatDateFull(ds?: string): string {
  if (!ds) return '-'
  const d = new Date(ds)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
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
