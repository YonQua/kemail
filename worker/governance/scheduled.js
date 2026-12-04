import { invalidateAnalysisMemoryCache } from '../analysis/cache.js'
import {
  AUTO_CLEAN_DAYS,
  DAY_IN_MS,
} from '../shared/constants.js'
import { deleteMessagesBefore } from '../messages/store.js'
import { executeScheduledGovernance } from './executor.js'
import { GovernanceTablesMissingError } from './store.js'
import { logError } from '../shared/logging.js'

async function runFallbackRetentionCleanup(env) {
  const cutoffIso = new Date(Date.now() - AUTO_CLEAN_DAYS * DAY_IN_MS).toISOString()
  const result = await deleteMessagesBefore(env, cutoffIso)
  const deleted = result.meta.changes || 0
  return {
    cutoffIso,
    deleted,
  }
}

export async function runScheduled(_event, env) {
  try {
    const outcome = await executeScheduledGovernance(env)
    const totalDeleted =
      Number(outcome?.retention?.deleted_count || 0) + Number(outcome?.rules?.deleted_count || 0)
    if (totalDeleted > 0) {
      invalidateAnalysisMemoryCache()
      console.log(
        `[定时治理] retention=${Number(outcome?.retention?.deleted_count || 0)} rule_cleanup=${Number(outcome?.rules?.deleted_count || 0)}`
      )
    }
  } catch (err) {
    if (err instanceof GovernanceTablesMissingError) {
      try {
        const fallback = await runFallbackRetentionCleanup(env)
        if (fallback.deleted > 0) {
          invalidateAnalysisMemoryCache()
          console.log(`[定时清理] 已删除 ${fallback.deleted} 封超过 ${AUTO_CLEAN_DAYS} 天的旧邮件`)
        }
        return
      } catch (fallbackError) {
        logError('Scheduled fallback cleanup failed', fallbackError, {
          autoCleanDays: AUTO_CLEAN_DAYS,
        })
        return
      }
    }
    logError('Scheduled cleanup failed', err, { autoCleanDays: AUTO_CLEAN_DAYS })
  }
}
