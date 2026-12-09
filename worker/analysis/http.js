import { readThroughAnalysisCache } from './cache.js'
import { analysisCacheHeaders, jsonResponse } from '../http/response.js'
import {
  GovernanceTablesMissingError,
  readEffectiveRetentionDays,
} from '../governance/store.js'
import {
  buildUtcDayRange,
  readCurrentMailboxSummary,
  readHistoricalSummary,
  readHistoricalTopSenders,
  readHistoricalTrend,
} from './store.js'
import { parseMessageLimit } from '../messages/query.js'
import { logError } from '../shared/logging.js'

function parseAnalysisDays(url, defaultDays = 14) {
  const daysRaw = parseInt(url.searchParams.get('days') || '', 10)
  return Number.isFinite(daysRaw) && daysRaw > 0 ? Math.min(daysRaw, 90) : defaultDays
}

function isMissingMetricsTableError(error) {
  const message = String(error?.message || error || '')
  return message.includes('mail_daily_metrics') || message.includes('mail_sender_daily_metrics')
}

async function respondWithAnalysisCache(cacheKey, producer) {
  const payload = await readThroughAnalysisCache(cacheKey, producer)
  return jsonResponse(payload, 200, analysisCacheHeaders())
}

export async function handleAnalysisSummaryRequest({ env, url }) {
  const path = url.pathname
  try {
    return await respondWithAnalysisCache('summary', async () => {
      const currentSummary = await readCurrentMailboxSummary(env)
      let effectiveRetentionDays = -1
      try {
        effectiveRetentionDays = await readEffectiveRetentionDays(env)
      } catch (error) {
        if (!(error instanceof GovernanceTablesMissingError)) {
          throw error
        }
      }
      const historyWindow = buildUtcDayRange(
        7,
        effectiveRetentionDays >= 0 ? effectiveRetentionDays : undefined
      )
      const historicalSummary = await readHistoricalSummary(env, {
        todayDay: historyWindow.todayDay,
        startDay: historyWindow.startDay,
      })

      return {
        ok: true,
        summary: {
          currentTotal: currentSummary.currentTotal,
          totalReceived: historicalSummary.totalReceived,
          todayReceived: historicalSummary.todayReceived,
          last7DaysReceived: historicalSummary.last7DaysReceived,
          totalDeleted: historicalSummary.totalDeleted,
          todayDeleted: historicalSummary.todayDeleted,
          last7DaysDeleted: historicalSummary.last7DaysDeleted,
          unread: currentSummary.unread,
          historyStartDay: historicalSummary.historyStartDay,
          dayBucketTimezone: historyWindow.dayBucketTimezone,
          retentionDays: historyWindow.retentionDays,
          start: historyWindow.startIso,
          end: historyWindow.nowIso,
        },
      }
    })
  } catch (error) {
    if (isMissingMetricsTableError(error)) {
      return jsonResponse(
        {
          ok: false,
          error: 'Metrics tables missing, run the D1 migration first',
          code: 'METRICS_MIGRATION_REQUIRED',
        },
        503
      )
    }
    logError('Analysis summary failed', error, { path })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAnalysisTrendRequest({ url, env }) {
  const path = url.pathname
  const days = parseAnalysisDays(url, 14)

  try {
    return await respondWithAnalysisCache(`trend:${days}`, async () => {
      const range = buildUtcDayRange(days)
      const series = await readHistoricalTrend(env, {
        startDay: range.startDay,
        todayDay: range.todayDay,
        days,
      })

      return {
        ok: true,
        trend: {
          days,
          start: range.startIso,
          end: range.nowIso,
          dayBucketTimezone: range.dayBucketTimezone,
          series,
        },
      }
    })
  } catch (error) {
    if (isMissingMetricsTableError(error)) {
      return jsonResponse(
        {
          ok: false,
          error: 'Metrics tables missing, run the D1 migration first',
          code: 'METRICS_MIGRATION_REQUIRED',
        },
        503
      )
    }
    logError('Analysis trend failed', error, { path, days })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleAnalysisSendersRequest({ url, env }) {
  const path = url.pathname
  const limit = parseMessageLimit(url.searchParams.get('limit'))
  const days = parseAnalysisDays(url, 14)

  try {
    return await respondWithAnalysisCache(`senders:${days}:${limit}`, async () => {
      const range = buildUtcDayRange(days)
      const senders = await readHistoricalTopSenders(env, {
        startDay: range.startDay,
        todayDay: range.todayDay,
        limit,
      })

      return {
        ok: true,
        days,
        start: range.startIso,
        end: range.nowIso,
        dayBucketTimezone: range.dayBucketTimezone,
        senders,
      }
    })
  } catch (error) {
    if (isMissingMetricsTableError(error)) {
      return jsonResponse(
        {
          ok: false,
          error: 'Metrics tables missing, run the D1 migration first',
          code: 'METRICS_MIGRATION_REQUIRED',
        },
        503
      )
    }
    logError('Analysis senders failed', error, { path, limit, days })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}
