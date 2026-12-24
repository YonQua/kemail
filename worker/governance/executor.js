import { AUTO_CLEAN_DAYS, DAY_IN_MS, DEFAULT_CLEANUP_RULE_DELETE_BATCH_SIZE } from '../shared/constants.js'
import { deleteSelected } from '../messages/deletion.js'
import { messageContains } from '../messages/query.js'
import { MESSAGE_TABLE } from '../messages/store.js'
import {
  hasCleanupRuleMatcher,
  listCleanupRules,
  normalizeCleanupRuleInput,
  readGovernanceSettings,
  finishRun,
  updateEmptyRuleResults,
  updateGovernanceRulesStatus,
  updateGovernanceScheduledStatus,
} from './store.js'

import { logError } from '../shared/logging.js'

function normalizeBatchSize(value) {
  const parsed = parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_CLEANUP_RULE_DELETE_BATCH_SIZE
  return Math.min(parsed, 1000)
}

function buildCleanupRuleWhere(normalizedRule) {
  const conditions = []
  const params = []

  if (normalizedRule.recipient) {
    conditions.push('recipient = ?')
    params.push(normalizedRule.recipient)
  }

  if (normalizedRule.sender_contains) {
    conditions.push(messageContains('sender'))
    params.push(normalizedRule.sender_contains)
  }

  if (normalizedRule.subject_contains) {
    conditions.push(messageContains('subject'))
    params.push(normalizedRule.subject_contains)
  }

  return {
    whereClause: conditions.length ? `WHERE ${conditions.join(' AND ')}` : 'WHERE 0',
    params,
  }
}

async function countEmailsByWhereClause(env, whereClause, params) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS total FROM ${MESSAGE_TABLE} ${whereClause}`)
    .bind(...params)
    .first()
  return Number(row?.total || 0)
}

export async function countCleanupRuleMatches(env, rule) {
  const normalizedRule = normalizeCleanupRuleInput(rule)
  if (!hasCleanupRuleMatcher(normalizedRule)) {
    return 0
  }
  const { whereClause, params } = buildCleanupRuleWhere(normalizedRule)
  return countEmailsByWhereClause(env, whereClause, params)
}

async function runCleanup(env, options, { rule, days, whereClause, params, skipped }) {
  const group = options.groupId || crypto.randomUUID()
  const role = options.role || 'admin'
  const source = rule ? 'rule' : 'retention'
  const started = options.triggeredAt
  const run = { id: crypto.randomUUID(), ruleId: rule?.id || null, started }
  const limit = normalizeBatchSize(options.batchSize)
  let error = skipped && rule ? 'Rule has no matcher' : ''
  let snapshot
  if (!skipped) {
    try {
      snapshot = await env.DB.prepare(`SELECT count(*) AS n,max(id) AS high FROM emails ${whereClause}`).bind(...params).first()
    } catch (cause) {
      logError('Cleanup match query failed', cause)
      error = '匹配查询失败'
    }
  }
  const matched = skipped ? 0 : snapshot?.n ?? null
  if (rule && role === 'system' && !skipped && matched === 0) {
    return { status: 'success', match_count: 0, deleted_count: 0, skipped: false, error: '' }
  }
  await env.DB.prepare(`INSERT INTO mail_cleanup_runs
    (id,group_id,source,actor_role,rule_id,rule_name,retention_days,started_at,status)
    VALUES(?,?,?,?,?,?,?,?,'running')`).bind(run.id, group, source, role,
      run.ruleId, rule?.name || null, days ?? null, started).run()
  let deleted = 0
  try {
    while (matched !== null && deleted < matched) {
      const rows = await deleteSelected(env, {
        selection: `${whereClause} AND id<=? ORDER BY received_at DESC,id DESC LIMIT ?`,
        params: [...params, snapshot.high, limit], source, role, run,
      })
      deleted += rows.length
      if (rows.length < limit) break
    }
  } catch (cause) {
    logError('Cleanup batch failed', cause)
    error = '清理中断，请核对已提交数量'
  }
  const status = skipped ? 'skipped' : error ? 'failed' : 'success'
  const result = await finishRun(env, run, matched, status, error)
  return { ...result, run_id: run.id, match_count: matched, skipped: !!skipped }
}

export async function executeRetentionCleanup(env, options = {}) {
  const settings = options.settings || await readGovernanceSettings(env)
  const triggeredAt = options.triggeredAt || new Date().toISOString()
  const days = settings.retention_days || AUTO_CLEAN_DAYS
  const cutoff = new Date(Date.parse(triggeredAt) - days * DAY_IN_MS).toISOString()
  const result = await runCleanup(env, { ...options, triggeredAt }, {
    days, whereClause: 'WHERE received_at < ?', params: [cutoff], skipped: !settings.retention_enabled,
  })
  return { ...result, triggered_at: triggeredAt, retention_enabled: settings.retention_enabled, retention_days: days, cutoff_iso: cutoff }
}

export async function executeCleanupRule(env, rule, options = {}) {
  const triggeredAt = options.triggeredAt || new Date().toISOString()
  if (!rule.id) throw new Error('Expected a stored rule')
  const normalized = normalizeCleanupRuleInput(rule)
  const skipped = !hasCleanupRuleMatcher(normalized)
  const result = await runCleanup(env, { ...options, triggeredAt }, { rule, skipped, ...buildCleanupRuleWhere(normalized) })
  return { ...result, rule_id: rule.id, rule_name: normalized.name, triggered_at: triggeredAt }
}

export async function executeEnabledRules(env, rules, {
  triggeredAt = new Date().toISOString(), groupId = crypto.randomUUID(), role = 'admin',
} = {}) {
  const results = []
  const errors = []

  for (const rule of rules) {
    try {
      const result = await executeCleanupRule(env, rule, {
        triggeredAt,
        role, groupId,
      })
      if (result.error) errors.push(result.error)
      results.push(result)
    } catch (error) {
      logError('Rule execution failed', error)
      const message = '规则执行异常，请查阅执行记录'
      errors.push(message)
      results.push({
        rule_id: Number(rule?.id || 0),
        rule_name: rule?.name || '',
        status: 'unknown',
        match_count: null,
        deleted_count: null,
        triggered_at: triggeredAt,
        skipped: false,
        error: message,
      })
    }
  }

  if (role === 'system') {
    const ids = results.filter(item => item.status === 'success' && item.match_count === 0)
      .map(item => item.rule_id)
    await updateEmptyRuleResults(env, ids, triggeredAt).catch(cause => {
      logError('Empty rule summary failed', cause)
      errors.push('零命中规则摘要更新失败')
    })
  }
  const unknown = results.some(item => item.deleted_count == null)
  const deletedCount = unknown ? null : results.reduce((sum, item) => sum + item.deleted_count, 0)
  if (!unknown) await updateGovernanceRulesStatus(env, {
    rules_last_run_at: triggeredAt,
    rules_last_deleted_count: deletedCount,
    rules_last_rule_count: results.length,
    rules_last_error: errors.join(' | '),
    updated_at: triggeredAt,
  }).catch(() => errors.push('任务摘要更新失败'))

  return {
    status: results.some(item => item.status === 'unknown') ? 'unknown'
      : errors.length ? (deletedCount ? 'partial' : 'failed') : 'success',
    triggered_at: triggeredAt,
    rule_count: results.length,
    deleted_count: deletedCount,
    errors,
    results,
  }
}

export async function executeScheduledGovernance(env, options = {}) {
  const triggeredAt = options?.triggeredAt || new Date().toISOString()

  const settings = await readGovernanceSettings(env)
  try {
    const enabledRules = (await listCleanupRules(env)).filter((rule) => rule.enabled)
    const groupId = crypto.randomUUID()
    const retention = await executeRetentionCleanup(env, { settings, triggeredAt, groupId, role: 'system' })
    const rules = await executeEnabledRules(env, enabledRules, {
      triggeredAt,
      groupId, role: 'system',
    })

    await updateGovernanceScheduledStatus(env, {
      scheduled_last_run_at: triggeredAt,
      scheduled_last_error: [retention.error, ...rules.errors].filter(Boolean).join(' | '),
      updated_at: triggeredAt,
    })

    return {
      triggered_at: triggeredAt,
      retention,
      rules,
    }
  } catch (error) {
    const message = String(error?.message || 'Unknown error')
    await updateGovernanceScheduledStatus(env, {
      scheduled_last_run_at: triggeredAt,
      scheduled_last_error: message,
      updated_at: triggeredAt,
    }).catch((statusError) => logError('Failed to record scheduled governance error', statusError))
    throw error
  }
}
