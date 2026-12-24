import { pruneAudit } from './audit.js'
import { exclusive, syncTeams } from '../sending/sync.js'
import { syncDomainPool } from '../domains/service.js'
import { notifyInbox } from '../messages/inbox-push.js'
import { executeScheduledGovernance } from './executor.js'
import { GovernanceTablesMissingError } from './store.js'
import { logError } from '../shared/logging.js'
import { normalizeText } from '../shared/text.js'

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
    const retention = outcome.retention.deleted_count
    const rules = outcome.rules.deleted_count
    if (retention !== 0 || rules !== 0) {
      console.log(`[定时治理] retention=${retention} rule_cleanup=${rules}`)
    }
    if (retention > 0 || outcome.rules.results.some(rule => rule.deleted_count > 0)) {
      await notifyInbox(env, 'mail.deleted').catch(error => logError('Inbox push failed', error))
    }
  } catch (err) {
    if (err instanceof GovernanceTablesMissingError) {
      logError('Scheduled cleanup requires the D1 governance migration', err)
    } else {
      logError('Scheduled cleanup failed', err)
    }
  }

  await pruneAudit(env).catch(error => logError('Audit maintenance failed', error))
  await runScheduledDomainSync(env)
  if (env.RESEND_ENCRYPTION_KEY) {
    await exclusive(env.DB, signal => syncTeams(env, signal))
      .catch(error => logError('Resend sync failed', error))
  }
}
