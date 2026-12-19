import {
  ANALYSIS_RATE_LIMIT,
  ANALYSIS_RATE_WINDOW,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW,
  RATE_LIMIT,
  RATE_WINDOW,
  WRITE_RATE_LIMIT,
  WRITE_RATE_WINDOW,
} from '../shared/constants.js'
import { jsonResponse } from './response.js'
import { API_AUTH_LEVEL, API_RATE_LIMIT_CLASS } from './policy.js'

// 管理后台列表刷新、详情切换和批量操作会产生一串短时间读请求，因此读限流单独放宽。
const ADMIN_READ_RATE_LIMIT = 200
const ADMIN_READ_RATE_WINDOW = 60
const MAX_MEMORY_RATE_LIMIT_ENTRIES = 2048
const MAX_SECRET_DIGEST_CACHE_ENTRIES = 32
const memoryRateLimitStores = new WeakMap()
const fallbackMemoryRateLimitStore = new Map()
const secretDigestCache = new Map()
const textEncoder = new TextEncoder()

function buildRateLimitPolicy(scope, limit, windowSeconds, storage = 'memory') {
  return Object.freeze({ scope, limit, windowSeconds, storage })
}

export const UNAUTHORIZED_RATE_LIMIT_POLICY = buildRateLimitPolicy(
  'unauthorized',
  RATE_LIMIT,
  RATE_WINDOW,
  'kv'
)

const ANALYSIS_RATE_LIMIT_POLICY = buildRateLimitPolicy(
  'authorized-analysis',
  ANALYSIS_RATE_LIMIT,
  ANALYSIS_RATE_WINDOW
)

const AUTHORIZED_WRITE_RATE_LIMIT_POLICY = buildRateLimitPolicy(
  'authorized-write',
  WRITE_RATE_LIMIT,
  WRITE_RATE_WINDOW
)

const AUTHORIZED_ADMIN_READ_RATE_LIMIT_POLICY = buildRateLimitPolicy(
  'authorized-admin-read',
  ADMIN_READ_RATE_LIMIT,
  ADMIN_READ_RATE_WINDOW
)

const AUTHORIZED_READ_RATE_LIMIT_POLICY = buildRateLimitPolicy(
  'authorized-read',
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW
)

const AUTHORIZED_RATE_LIMIT_POLICIES = Object.freeze({
  [API_RATE_LIMIT_CLASS.ANALYSIS]: ANALYSIS_RATE_LIMIT_POLICY,
  [API_RATE_LIMIT_CLASS.WRITE]: AUTHORIZED_WRITE_RATE_LIMIT_POLICY,
  [API_RATE_LIMIT_CLASS.ADMIN_READ]: AUTHORIZED_ADMIN_READ_RATE_LIMIT_POLICY,
  [API_RATE_LIMIT_CLASS.READ]: AUTHORIZED_READ_RATE_LIMIT_POLICY,
})

export function getBearerToken(request) {
  const authHeader = request.headers.get('Authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7)
  }
  return ''
}

export const API_ROLE = Object.freeze({
  READ: 'read',
  CONSUME: 'consume',
  ADMIN: 'admin',
})

async function computeSha256Bytes(value) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value))
  return new Uint8Array(digest)
}

async function getCachedSecretDigest(secret) {
  if (typeof secret !== 'string' || !secret) return null
  const cached = secretDigestCache.get(secret)
  if (cached) return cached
  const bytes = await computeSha256Bytes(secret)
  if (secretDigestCache.size >= MAX_SECRET_DIGEST_CACHE_ENTRIES) {
    const oldestKey = secretDigestCache.keys().next().value
    if (oldestKey !== undefined) secretDigestCache.delete(oldestKey)
  }
  secretDigestCache.set(secret, bytes)
  return bytes
}

function timingSafeBytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b)
  }
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

export function roleSecrets(env) {
  return {
    [API_ROLE.READ]: env.READ_API_KEY,
    [API_ROLE.CONSUME]: env.CONSUME_API_KEY,
    [API_ROLE.ADMIN]: env.ADMIN_API_KEY,
  }
}

export async function resolveApiRole(token, env) {
  if (!token || !token.trim()) return null
  const tokenBytes = await computeSha256Bytes(token)
  const candidates = Object.entries(roleSecrets(env))
  const digests = await Promise.all(candidates.map(([, key]) => getCachedSecretDigest(key)))
  let matchedRole = null
  let matchCount = 0
  for (let i = 0; i < candidates.length; i += 1) {
    if (timingSafeBytesEqual(tokenBytes, digests[i])) {
      matchedRole = candidates[i][0]
      matchCount += 1
    }
  }
  return matchCount === 1 ? matchedRole : null
}

function getMemoryRateLimitStore(env) {
  const holder = env?.DB || env?.CACHE || env
  if (!holder || (typeof holder !== 'object' && typeof holder !== 'function')) {
    return fallbackMemoryRateLimitStore
  }

  let store = memoryRateLimitStores.get(holder)
  if (!store) {
    store = new Map()
    memoryRateLimitStores.set(holder, store)
  }
  return store
}

async function buildRateLimitIdentity(request, token = '') {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  if (!token) return ip

  const digestBytes = secretDigestCache.get(token) || (await computeSha256Bytes(token))
  let tokenHash = ''
  for (let i = 0; i < 8; i += 1) {
    tokenHash += digestBytes[i].toString(16).padStart(2, '0')
  }
  return `${ip}:${tokenHash}`
}

function readMemoryRateLimitCount(store, key, now) {
  const entry = store.get(key)
  if (!entry) return 0
  if (entry.expiresAt <= now) {
    store.delete(key)
    return 0
  }
  return entry.count
}

function pruneMemoryRateLimitStore(store, now, maxEntries = MAX_MEMORY_RATE_LIMIT_ENTRIES) {
  if (store.size < maxEntries) return
  for (const [key, entry] of store) {
    if (entry.expiresAt <= now) store.delete(key)
  }
  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value
    if (oldestKey === undefined) break
    store.delete(oldestKey)
  }
}

export async function checkRateLimit(request, env, options) {
  const identity = await buildRateLimitIdentity(request, options.token)
  const key = `ratelimit:${options.scope}:${identity}`

  if (options.storage === 'memory') {
    const store = getMemoryRateLimitStore(env)
    const now = Date.now()
    const current = readMemoryRateLimitCount(store, key, now)
    if (current >= options.limit) return false
    if (!store.has(key)) {
      pruneMemoryRateLimitStore(store, now, options.maxEntries || MAX_MEMORY_RATE_LIMIT_ENTRIES)
    }
    store.delete(key)
    store.set(key, {
      count: current + 1,
      expiresAt: now + options.windowSeconds * 1000,
    })
    return true
  }

  if (!env.CACHE) return true
  const current = parseInt((await env.CACHE.get(key)) || '0', 10)
  if (current >= options.limit) return false
  await env.CACHE.put(key, String(current + 1), { expirationTtl: options.windowSeconds })
  return true
}

export function getAuthorizedRateLimitPolicy(rateLimitClass) {
  return AUTHORIZED_RATE_LIMIT_POLICIES[rateLimitClass]
}

export function canConsume(role) {
  return role === API_ROLE.CONSUME || role === API_ROLE.ADMIN
}

export function ensureApiRouteAccess(role, authLevel) {
  if (authLevel === API_AUTH_LEVEL.NONE || role === API_ROLE.ADMIN) return null
  if (authLevel === API_AUTH_LEVEL.ADMIN) {
    return jsonResponse({ ok: false, error: 'Admin access required' }, 403)
  }
  if (!role) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401)
  if (authLevel === API_AUTH_LEVEL.READ ||
      (authLevel === API_AUTH_LEVEL.CONSUME && canConsume(role))) return null
  return jsonResponse({ ok: false, error: 'Forbidden' }, 403)
}
