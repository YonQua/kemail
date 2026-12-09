import {
  checkRateLimit,
  ensureApiRouteAccess,
  getAuthorizedRateLimitPolicy,
  getBearerToken,
  resolveApiRole,
  UNAUTHORIZED_RATE_LIMIT_POLICY,
} from './auth.js'
import {
  isStaticAssetPath,
  methodNotAllowed,
  isStaticDocumentPath,
  jsonResponse,
  optionsResponse,
} from './response.js'
import { resolveApiRoute } from './routes.js'
import { API_RATE_LIMIT_CLASS } from './policy.js'
import { handleStaticAssetRequest, handleStaticDocumentRequest } from './static-assets.js'
import { logError } from '../shared/logging.js'

function tooManyRequestsResponse(policy) {
  return jsonResponse(
    { ok: false, error: 'Too many requests' },
    429,
    { 'Retry-After': String(policy.windowSeconds) }
  )
}

export async function handleFetch(request, env) {
  const url = new URL(request.url)
  const path = url.pathname

  if (request.method === 'OPTIONS') {
    return optionsResponse()
  }

  const isStaticDocument = isStaticDocumentPath(path)
  const isStaticAsset = isStaticAssetPath(path)
  const isApiRequest = path.startsWith('/api/')

  if (isStaticDocument) {
    return handleStaticDocumentRequest(request, env)
  }

  if (isStaticAsset) {
    return handleStaticAssetRequest(request, env)
  }
  const resolvedApiRoute = isApiRequest ? resolveApiRoute(path, request.method) : null

  if (!resolvedApiRoute) return jsonResponse({ ok: false, error: 'Not found' }, 404)
  const { operation, params, allowedMethods } = resolvedApiRoute
  if (!operation) return methodNotAllowed(allowedMethods)

  const token = operation.readCredential
    ? (await operation.readCredential(request, env, url)) || ''
    : getBearerToken(request)
  const role = await resolveApiRole(token, env)
  const authFailure = ensureApiRouteAccess(role, operation.auth)
  if (authFailure) {
    if (!(await checkRateLimit(request, env, UNAUTHORIZED_RATE_LIMIT_POLICY))) {
      return tooManyRequestsResponse(UNAUTHORIZED_RATE_LIMIT_POLICY)
    }
    return authFailure
  }

  if (operation.rateLimit !== API_RATE_LIMIT_CLASS.NONE) {
    const rateLimitPolicy = getAuthorizedRateLimitPolicy(operation.rateLimit)
    if (!(await checkRateLimit(request, env, { ...rateLimitPolicy, token }))) {
      return tooManyRequestsResponse(rateLimitPolicy)
    }
  }
  try {
    return await operation.run({ request, env, url, role, params })
  } catch (error) {
    logError('Unhandled API route error', error, { path, method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}
