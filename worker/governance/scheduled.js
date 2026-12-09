import { recordMailDeleted } from '../analysis/service.js'
import { syncDomainPool } from '../domains/service.js'
import {
  AUTO_CLEAN_DAYS,
  DAY_IN_MS,
} from '../shared/constants.js'
import { deleteMessagesBefore } from '../messages/store.js'
import { executeScheduledGovernance } from './executor.js'
import { GovernanceTablesMissingError } from './store.js'
import { logError } from '../shared/logging.js'
import { normalizeText } from '../shared/text.js'

async function runFallbackRetentionCleanup(env) {
  const cutoffIso = new Date(Date.now() - AUTO_CLEAN_DAYS * DAY_IN_MS).toISOString()
  const result = await deleteMessagesBefore(env, cutoffIso)
  const deleted = result.meta.changes || 0
  return {
    cutoffIso,
    deleted,
  }
}

async function runScheduledDomainSync(env) {
  if (!normalizeText(env?.CLOUDFLARE_API_TOKEN)) return
  try {
    const outcome = await syncDomainPool(env, new Date(), { mode: 'scheduled' })
    const domains = Array.isArray(outcome?.domains) ? outcome.domains : []
    const missingCount = domains.filter((d) => d.zone_status === 'missing').length
    const inactiveCount = domains.filter((d) => d.zone_status && d.zone_status !== 'active').length
    if (missingCount > 0 || inactiveCount > 0) {
      console.log(
        `[定时域名同步] synced=${Number(outcome?.synced_count || 0)} inactive=${inactiveCount} missing=${missingCount}`
      )
    }
  } catch (err) {
    logError('Scheduled domain pool sync failed', err)
  }
}

export async function runScheduled(_event, env) {
  try {
    const outcome = await executeScheduledGovernance(env)
    const totalDeleted =
      Number(outcome?.retention?.deleted_count || 0) + Number(outcome?.rules?.deleted_count || 0)
    if (totalDeleted > 0) {
      console.log(
        `[定时治理] retention=${Number(outcome?.retention?.deleted_count || 0)} rule_cleanup=${Number(outcome?.rules?.deleted_count || 0)}`
      )
    }
  } catch (err) {
    if (err instanceof GovernanceTablesMissingError) {
      try {
        const fallback = await runFallbackRetentionCleanup(env)
        if (fallback.deleted > 0) {
          await recordMailDeleted(env, fallback.deleted)
          console.log(`[定时清理] 已删除 ${fallback.deleted} 封超过 ${AUTO_CLEAN_DAYS} 天的旧邮件`)
        }
      } catch (fallbackError) {
        logError('Scheduled fallback cleanup failed', fallbackError, {
          autoCleanDays: AUTO_CLEAN_DAYS,
        })
      }
    } else {
      logError('Scheduled cleanup failed', err, { autoCleanDays: AUTO_CLEAN_DAYS })
    }
  }

  await runScheduledDomainSync(env)
}
