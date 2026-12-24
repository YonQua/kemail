import { invalidateAnalysisMemoryCache } from './cache.js'
export { prepareReceivedMetrics } from './store.js'

export function notifyMetricsChanged() {
  invalidateAnalysisMemoryCache()
}
