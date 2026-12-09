import { logError } from '../shared/logging.js'
import { invalidateAnalysisMemoryCache } from './cache.js'
import { incrementDeletedMetrics, incrementReceivedMetrics } from './store.js'

export async function recordMailReceived(env, payload) {
  await incrementReceivedMetrics(env, payload)
  invalidateAnalysisMemoryCache()
}

export async function recordMailDeleted(env, deletedCount, now = new Date()) {
  const delta = Math.trunc(Number(deletedCount || 0))
  if (!Number.isFinite(delta) || delta <= 0) return false
  try {
    await incrementDeletedMetrics(env, delta, now)
    return true
  } catch (error) {
    logError('Deleted metrics update failed', error, { deletedCount: delta })
    return false
  } finally {
    invalidateAnalysisMemoryCache()
  }
}

export function notifyMetricsChanged() {
  invalidateAnalysisMemoryCache()
}
