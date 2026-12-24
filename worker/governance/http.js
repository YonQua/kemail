import { parseJsonPayload, parseBooleanFlag } from '../http/request-input.js'
import { notifyMetricsChanged } from '../analysis/service.js'
import { jsonResponse } from '../http/response.js'
import {
  countCleanupRuleMatches,
  executeCleanupRule,
  executeEnabledRules,
  executeRetentionCleanup,
} from './executor.js'
import {
  countCleanupRules,
  deleteCleanupRule,
  GovernanceTablesMissingError,
  hasCleanupRuleMatcher,
  insertCleanupRule,
  listCleanupRules,
  normalizeCleanupRuleInput,
  readGovernanceSettings,
  selectCleanupRuleById,
  updateCleanupRule,
  updateGovernanceSettings,
} from './store.js'
import { logError } from '../shared/logging.js'

function governanceMigrationRequiredResponse() {
  return jsonResponse(
    {
      ok: false,
      error: 'Governance tables missing, run the D1 migration first',
      code: 'GOVERNANCE_MIGRATION_REQUIRED',
    },
    503
  )
}

function buildGovernanceStatus(settings, totalRules, enabledRules) {
  return {
    retention: {
      enabled: settings.retention_enabled ? 1 : 0,
      retention_days: settings.retention_days,
      last_run_at: settings.retention_last_run_at,
      last_deleted_count: settings.retention_last_deleted_count,
      last_error: settings.retention_last_error,
    },
    rules: {
      total_rules: totalRules,
      enabled_rules: enabledRules,
      last_run_at: settings.rules_last_run_at,
      last_deleted_count: settings.rules_last_deleted_count,
      last_rule_count: settings.rules_last_rule_count,
      last_error: settings.rules_last_error,
    },
    scheduled: {
      last_run_at: settings.scheduled_last_run_at,
      last_error: settings.scheduled_last_error,
    },
  }
}

function validateRuleInput(rule) {
  if (!rule.name) {
    return 'Missing name'
  }
  if (!hasCleanupRuleMatcher(rule)) {
    return 'At least one matcher is required'
  }
  return ''
}

export async function getGovernanceSettings({ request, env }) {
  try {
    const settings = await readGovernanceSettings(env)
    return jsonResponse({ ok: true, settings })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Governance settings request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function updateGovernanceSettingsRequest({ request, env }) {
  try {
    const payload = await parseJsonPayload(request, 'Governance settings')
    if (payload == null) {
      return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
    }

    const updatePayload = {}

    if (Object.prototype.hasOwnProperty.call(payload, 'retention_enabled')) {
      const retentionEnabled = parseBooleanFlag(payload?.retention_enabled, false)
      if (retentionEnabled == null) {
        return jsonResponse({ ok: false, error: 'Invalid retention_enabled' }, 400)
      }
      updatePayload.retention_enabled = retentionEnabled ? 1 : 0
    }

    if (Object.prototype.hasOwnProperty.call(payload, 'retention_days')) {
      const retentionDaysRaw = payload?.retention_days
      const retentionDays =
        retentionDaysRaw == null || retentionDaysRaw === '' ? undefined : Number(retentionDaysRaw)
      if (retentionDays !== undefined && (!Number.isFinite(retentionDays) || retentionDays < 1)) {
        return jsonResponse({ ok: false, error: 'Invalid retention_days' }, 400)
      }
      if (retentionDays !== undefined) {
        updatePayload.retention_days = retentionDays
      }
    }

    if (!Object.keys(updatePayload).length) {
      return jsonResponse({ ok: false, error: 'No updatable governance fields provided' }, 400)
    }

    const settings = await updateGovernanceSettings(env, updatePayload)
    notifyMetricsChanged()
    return jsonResponse({ ok: true, settings })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Governance settings request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleGovernanceStatusRequest({ env }) {
  try {
    const settings = await readGovernanceSettings(env)
    const [totalRules, enabledRules] = await Promise.all([
      countCleanupRules(env),
      countCleanupRules(env, { onlyEnabled: true }),
    ])
    return jsonResponse({
      ok: true,
      status: buildGovernanceStatus(settings, totalRules, enabledRules),
    })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Governance status request failed', error)
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

function ruleConfig({ id, name, enabled, recipient, sender_contains, subject_contains }) {
  return { id, name, enabled, recipient, sender_contains, subject_contains }
}

async function checkConfirmation(request, expected) {
  if (!request.body) return null
  const input = await parseJsonPayload(request, 'Cleanup confirmation')
  if (!input) return jsonResponse({ ok: false, error: '无效确认内容' }, 400)
  if (!Object.hasOwn(input, 'expected')) return null
  const actual = input.expected
  const matches = Array.isArray(actual) && actual.length === expected.length &&
    expected.every((item, i) => Object.keys(item).every(key => actual[i]?.[key] === item[key]))
  return matches ? null : jsonResponse({ ok: false, error: '配置已变化，请刷新并重新确认' }, 409)
}

function cleanupResponse(result) {
  if (result.status === 'failed' || result.status === 'unknown') {
    const count = result.deleted_count == null ? '删除数量未知' : `已删除 ${result.deleted_count} 封`
    return jsonResponse({ ok: false, status: result.status, result, error: `${count}，请核对执行记录` }, 500)
  }
  return jsonResponse({ ok: true, result })
}

export async function handleGovernanceRetentionRunRequest({ env, request }) {
  try {
    const settings = await readGovernanceSettings(env)
    const conflict = await checkConfirmation(request, [{
      retention_enabled: !!settings.retention_enabled, retention_days: settings.retention_days,
    }])
    if (conflict) return conflict
    const result = await executeRetentionCleanup(env, { settings })
    return cleanupResponse(result)
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Governance retention run failed', error)
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function getCleanupRules({ request, env }) {
  try {
    const rules = await listCleanupRules(env)
    return jsonResponse({ ok: true, rules })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rules request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function createCleanupRule({ request, env }) {
  try {
    const payload = await parseJsonPayload(request, 'Cleanup rules create')
    if (payload == null) {
      return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
    }

    const rule = normalizeCleanupRuleInput(payload)
    const validationError = validateRuleInput(rule)
    if (validationError) {
      return jsonResponse({ ok: false, error: validationError }, 400)
    }

    const created = await insertCleanupRule(env, rule)
    return jsonResponse({ ok: true, rule: created }, 201)
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rules request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleCleanupRulePreviewRequest({ request, env }) {
  try {
    const payload = await parseJsonPayload(request, 'Cleanup rule preview')
    if (payload == null) {
      return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
    }

    const rule = normalizeCleanupRuleInput(payload)
    const validationError = validateRuleInput({
      ...rule,
      name: rule.name || 'preview',
    })
    if (validationError) {
      return jsonResponse({ ok: false, error: validationError }, 400)
    }

    const matchCount = await countCleanupRuleMatches(env, rule)
    return jsonResponse({
      ok: true,
      preview: {
        match_count: matchCount,
      },
    })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rule preview failed', error)
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleCleanupRulesRunRequest({ env, request }) {
  try {
    const rules = (await listCleanupRules(env)).filter(rule => rule.enabled)
    const conflict = await checkConfirmation(request, rules.map(ruleConfig))
    if (conflict) return conflict
    const result = await executeEnabledRules(env, rules)
    return cleanupResponse(result)
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rules run failed', error)
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function deleteCleanupRuleRequest({ request, env, params }) {
  const id = params.id
  try {
    const existing = await selectCleanupRuleById(env, id)
    if (!existing) {
      return jsonResponse({ ok: false, error: 'Not found' }, 404)
    }
    await deleteCleanupRule(env, id)
    return jsonResponse({ ok: true, deleted: String(id) })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rule detail request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function updateCleanupRuleRequest({ request, env, params }) {
  const id = params.id
  try {
    const payload = await parseJsonPayload(request, 'Cleanup rule update')
    if (payload == null) {
      return jsonResponse({ ok: false, error: 'Invalid request body' }, 400)
    }

    const existing = await selectCleanupRuleById(env, id)
    if (!existing) {
      return jsonResponse({ ok: false, error: 'Not found' }, 404)
    }

    const rule = normalizeCleanupRuleInput({ ...existing, ...payload })
    const validationError = validateRuleInput(rule)
    if (validationError) {
      return jsonResponse({ ok: false, error: validationError }, 400)
    }

    const updated = await updateCleanupRule(env, id, rule)
    return jsonResponse({ ok: true, rule: updated })
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rule detail request failed', error, { method: request.method })
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}

export async function handleCleanupRuleRunRequest({ env, params, request }) {
  const id = params.id
  try {
    const rule = await selectCleanupRuleById(env, id)
    if (!rule) {
      return jsonResponse({ ok: false, error: 'Not found' }, 404)
    }

    const conflict = await checkConfirmation(request, [ruleConfig(rule)])
    if (conflict) return conflict
    const result = await executeCleanupRule(env, rule)
    return cleanupResponse(result)
  } catch (error) {
    if (error instanceof GovernanceTablesMissingError) {
      return governanceMigrationRequiredResponse()
    }
    logError('Cleanup rule run failed', error)
    return jsonResponse({ ok: false, error: 'Internal error' }, 500)
  }
}
