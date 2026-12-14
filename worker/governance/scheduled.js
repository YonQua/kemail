import { recordMailDeleted } from '../analysis/service.js'
import { syncDomainPool } from '../domains/service.js'
import {
  AUTO_CLEAN_DAYS,
  DAY_IN_MS,
} from '../shared/constants.js'
import { notifyInbox } from '../messages/inbox-push.js'
import { deleteMessagesBefore } from '../messages/store.js'
import { executeScheduledGovernance } from './executor.js'
import { GovernanceTablesMissingError } from './store.js'
import { logError } from '../shared/logging.js'
import { normalizeText } from '../shared/text.js'

async function runFallbackRetentionCleanup(env) {
  const cutoffIso = new Date(Date.now() - AUTO_CLEAN_DAYS * DAY_IN_MS).toISOString()
  const result = await deleteMessagesBefore(env, cutoffIso)
  return Number(result.meta.changes || 0)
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
  let totalDeleted = 0
  try {
    const outcome = await executeScheduledGovernance(env)
    const retention = Number(outcome.retention.deleted_count)
    const rules = Number(outcome.rules.deleted_count)
    totalDeleted = retention + rules
    if (totalDeleted > 0) {
      console.log(`[定时治理] retention=${retention} rule_cleanup=${rules}`)
    }
  } catch (err) {
    if (err instanceof GovernanceTablesMissingError) {
      try {
        totalDeleted = await runFallbackRetentionCleanup(env)
        if (totalDeleted > 0) {
          await recordMailDeleted(env, totalDeleted)
          console.log(`[定时清理] 已删除 ${totalDeleted} 封超过 ${AUTO_CLEAN_DAYS} 天的旧邮件`)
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

  if (totalDeleted > 0) {
    await notifyInbox(env, 'mail.deleted').catch(error => logError('Inbox push failed', error))
  }
  await runScheduledDomainSync(env)
}
