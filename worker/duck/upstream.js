export class DuckError extends Error {
  constructor(code, operation) {
    super(code)
    this.code = code
    this.operation = operation
  }
}

export function createUpstream(fetcher = fetch) {
  async function call(path, { token, query, method = 'GET', operationId, timeoutMs = 10000 } = {}) {
    const write = method !== 'GET'
    const url = new URL('https://quack.duckduckgo.com/api' + path)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    let response
    let data
    let bodyError
    const signal = AbortSignal.timeout(timeoutMs)
    const started = Date.now()
    const report = (fields) => {
      if (operationId) console.warn('[Duck issue] Upstream response', {
        operationId, elapsedMs: Date.now() - started, ...fields,
      })
    }
    try {
      response = await fetcher(url, {
        method, redirect: 'manual', signal,
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      })
      data = await response.json().catch(error => {
        bodyError = signal.aborted || error?.name === 'TimeoutError' ? 'timeout'
          : error instanceof SyntaxError ? 'invalid_json' : 'body_read_failed'
        return null
      })
    } catch (error) {
      report({ result: error?.name === 'TimeoutError' ? 'timeout' : 'fetch_failed' })
      throw new DuckError(write ? 'RESULT_UNKNOWN' : 'UPSTREAM_ERROR')
    }
    if (operationId && (!response.ok || !data || data.error || typeof data.address !== 'string')) {
      const errorCode = ['max_number_of_addresses_reached', 'invalid_token'].find(code => code === data?.error)
      report({
        httpStatus: response.status,
        responseKind: bodyError ?? (!data ? 'no_json' : data.error ? 'json_error' : 'json'),
        ...(errorCode ? { upstreamError: errorCode } : {}),
      })
    }
    if (response.status === 429 || data?.error === 'max_number_of_addresses_reached') {
      const error = new DuckError('UPSTREAM_RATE_LIMITED')
      error.dailyLimit = data?.error === 'max_number_of_addresses_reached'
      throw error
    }
    if (response.status === 401 || data?.error === 'invalid_token') throw new DuckError('TOKEN_INVALID')
    if (response.status === 404 && query?.address) throw new DuckError('ALIAS_NOT_FOUND')
    if (!response.ok || !data || data.error) throw new DuckError(write ? 'RESULT_UNKNOWN' : 'UPSTREAM_ERROR')
    return data
  }

  return {
    check: (user, token) => call('/auth/validate-autofill', { token, query: { user } }),
    aliasStatus: (token, address) => call('/email/addresses', { token, query: { address } }),
    setAliasActive: (token, address, active) => call('/email/addresses', {
      token, method: 'PUT', query: { address, active: String(active) },
    }),
    issue: (token, operationId, timeoutMs) => call('/email/addresses', { token, method: 'POST', operationId, timeoutMs }),
  }
}
