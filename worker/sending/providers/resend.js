export class ResendError extends Error {
  constructor(code, status = 0, retryAfterSeconds = null) {
    super(code)
    this.name = 'ResendError'
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function singleLine(value) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n\0]/.test(value)
}

function addresses(value) {
  const list = Array.isArray(value) ? value : [value]
  return list.length > 0 && list.every(singleLine)
}

function httpError(response, sending) {
  const { status } = response
  const retry = response.headers.get('retry-after')
  const delay = retry && /^\d+$/.test(retry) ? Number(retry) : null
  if (sending && (status >= 500 || status === 408 || status < 400)) {
    return new ResendError('RESULT_UNKNOWN', status, delay)
  }
  const codes = {
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'IDEMPOTENCY_CONFLICT',
    429: 'RATE_LIMITED',
  }
  return new ResendError(codes[status] ?? (status >= 400 && status < 500 ? 'REQUEST_REJECTED' : 'UPSTREAM_ERROR'), status, delay)
}

// Only expose a short plain-text domain error to the administrator.
function domainErrorMessage(message, apiKey) {
  if (!message || message.includes(apiKey) ||
      /[<>\u0000-\u001f\u007f]|authorization|bearer\s|cookie|x-api-key|https?:\/\/[^\s]*[?@]|re_[\w-]{8,}|[\w-]{32,}/i.test(message)) return undefined
  const text = message.trim()
  return text.length > 320 ? text.slice(0, 319) + '…' : text || undefined
}

export function createResend(apiKey, fetcher = fetch, deadline) {
  if (!singleLine(apiKey) || /\s/.test(apiKey)) throw new ResendError('INVALID_API_KEY')

  async function request(path, options = {}) {
    const sending = path === '/emails' && options.method === 'POST'
    const unknown = sending ? 'RESULT_UNKNOWN' : 'UPSTREAM_ERROR'
    let response
    try {
      response = await fetcher('https://api.resend.com' + path, {
        ...options,
        headers: { Authorization: 'Bearer ' + apiKey, ...options.headers },
        redirect: 'manual',
        signal: deadline ? AbortSignal.any([deadline, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      })
    } catch {
      throw new ResendError(unknown)
    }
    if (!response.ok) {
      const error = httpError(response, sending)
      if (path.startsWith('/domains')) {
        error.stage = options.method !== 'POST' ? 'lookup' : path === '/domains' ? 'create' : 'verify'
        const body = await response.json().catch(() => null)
        const message = typeof body?.message === 'string' ? body.message : ''
        if (response.status >= 400 && response.status < 500) error.upstreamMessage = domainErrorMessage(message, apiKey)
        if (response.status === 422 && error.stage === 'create' && /free public domains?/i.test(message)) error.code = 'PUBLIC_DOMAIN'
        else if (body?.name === 'restricted_api_key') error.code = 'FORBIDDEN'
        else if (error.code === 'REQUEST_REJECTED' || response.status === 409) {
          if (/already (exists|registered|in use|verified|added)/i.test(message)) error.code = 'DOMAIN_EXISTS'
          else if (/domain.{0,30}(limit|quota)|maximum number of domains|limit of .{0,8} domains/i.test(message)) error.code = 'TEAM_LIMIT'
          else if (/invalid domain|domain.{0,40}(invalid|not allowed|not supported|prohibited|restricted)/i.test(message)) error.code = 'DOMAIN_REJECTED'
          else error.code = 'REQUEST_REJECTED'
        }
      }
      throw error
    }
    try {
      return await response.json()
    } catch {
      throw new ResendError(unknown, response.status)
    }
  }

  // The caller must reuse the same operation ID and payload for a retry.
  async function send({ from, to, subject, text, html, inReplyTo, references }, operationId) {
    if (!singleLine(operationId) || !/^[!-~]{1,256}$/.test(operationId)) {
      throw new ResendError('INVALID_OPERATION_ID')
    }
    if (!singleLine(from) || !addresses(to) || !singleLine(subject) ||
        [inReplyTo, references].some(value => value !== undefined && !singleLine(value)) ||
        [text, html].some(value => value !== undefined && typeof value !== 'string') ||
        !(text?.trim() || html?.trim())) {
      throw new ResendError('INVALID_MESSAGE')
    }
    const headers = {}
    if (inReplyTo) headers['In-Reply-To'] = inReplyTo
    if (references) headers.References = references
    const result = await request('/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': operationId },
      body: JSON.stringify({
        from, to, subject, text, html,
        headers: inReplyTo || references ? headers : undefined,
      }),
    })
    if (!singleLine(result?.id)) throw new ResendError('RESULT_UNKNOWN')
    return { id: result.id, status: 'accepted' }
  }

  async function getStatus(id) {
    if (!singleLine(id) || !/^[\w-]+$/.test(id)) throw new ResendError('INVALID_EMAIL_ID')
    const result = await request('/emails/' + id)
    if (result?.id !== id || !singleLine(result.last_event)) throw new ResendError('UPSTREAM_ERROR')
    return { id, status: result.last_event }
  }

  async function listDomains(after) {
    const query = after ? '?after=' + encodeURIComponent(after) : ''
    const result = await request('/domains' + query)
    if (!Array.isArray(result?.data) || typeof result.has_more !== 'boolean' ||
        result.data.some(row => !singleLine(row?.id) || !singleLine(row.name) || !singleLine(row.status)) ||
        (result.has_more && !result.data.length)) {
      throw new ResendError('UPSTREAM_ERROR')
    }
    return {
      domains: result.data.map(({ id, name, status, capabilities }) => ({
        id, name, status: capabilities?.sending === 'disabled' ? 'sending_disabled' : status,
      })),
      nextCursor: result.has_more ? result.data.at(-1).id : null,
    }
  }

  function createDomain(name) {
    return request('/domains', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, capabilities: { sending: 'enabled', receiving: 'disabled' } }),
    })
  }

  const getDomain = id => request('/domains/' + encodeURIComponent(id))
  const verifyDomain = id => request('/domains/' + encodeURIComponent(id) + '/verify', { method: 'POST' })
  return { send, getStatus, listDomains, createDomain, getDomain, verifyDomain }
}
