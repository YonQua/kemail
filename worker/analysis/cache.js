import { ANALYSIS_CACHE_TTL } from '../shared/constants.js'

// A short-lived UI cache should not grow with the number of parameter combinations.
const MAX_ANALYSIS_CACHE_ENTRIES = 128
const analysisResponseCache = new Map()
let analysisCacheGeneration = 0

function readAnalysisMemoryCache(cacheKey) {
  const cached = analysisResponseCache.get(cacheKey)
  if (!cached) return null
  if (cached.expiresAt <= Date.now()) {
    analysisResponseCache.delete(cacheKey)
    return null
  }
  return cached.payload
}

function writeAnalysisMemoryCache(cacheKey, payload) {
  const now = Date.now()
  for (const [key, cached] of analysisResponseCache) {
    if (cached.expiresAt <= now) analysisResponseCache.delete(key)
  }
  analysisResponseCache.delete(cacheKey)
  if (analysisResponseCache.size >= MAX_ANALYSIS_CACHE_ENTRIES) {
    analysisResponseCache.delete(analysisResponseCache.keys().next().value)
  }
  analysisResponseCache.set(cacheKey, {
    payload,
    expiresAt: now + ANALYSIS_CACHE_TTL * 1000,
  })
}

export function invalidateAnalysisMemoryCache() {
  analysisCacheGeneration += 1
  analysisResponseCache.clear()
}

export async function readThroughAnalysisCache(cacheKey, producer) {
  const cachedPayload = readAnalysisMemoryCache(cacheKey)
  if (cachedPayload) {
    return cachedPayload
  }

  const generation = analysisCacheGeneration
  const payload = await producer()
  // A query started before invalidation must not repopulate the cache afterwards.
  if (generation === analysisCacheGeneration) {
    writeAnalysisMemoryCache(cacheKey, payload)
  }
  return payload
}
