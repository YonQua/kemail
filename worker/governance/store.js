import { AUTO_CLEAN_DAYS, MAX_GOVERNANCE_RETENTION_DAYS } from '../shared/constants.js'
import { normalizeAddress, normalizeText } from '../shared/text.js'

const GOVERNANCE_SETTINGS_FIELDS =
  'id, retention_enabled, retention_days, retention_last_run_at, retention_last_deleted_count, retention_last_error, rules_last_run_at, rules_last_deleted_count, rules_last_rule_count, rules_last_error, scheduled_last_run_at, scheduled_last_error, created_at, updated_at'

const CLEANUP_RULE_FIELDS =
  'id, name, enabled, recipient, sender_contains, subject_contains, note, last_run_at, last_match_count, last_deleted_count, total_deleted_count, last_error, created_at, updated_at'

export class GovernanceTablesMissingError extends Error {
  constructor(message) {
    super(message)
    this.name = 'GovernanceTablesMissingError'
  }
}

function normalizeInt(value, fallback = 0) {
  const parsed = parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

function clampRetentionDays(value) {
  const parsed = normalizeInt(value, AUTO_CLEAN_DAYS)
  if (parsed < 1) return 1
  return Math.min(parsed, MAX_GOVERNANCE_RETENTION_DAYS)
}

function formatGovernanceSettingsRow(row) {
  if (!row || typeof row !== 'object') {
    return {
      retention_enabled: 1,
      retention_days: AUTO_CLEAN_DAYS,
      retention_last_run_at: '',
      retention_last_deleted_count: 0,
      retention_last_error: '',
      rules_last_run_at: '',
      rules_last_deleted_count: 0,
      rules_last_rule_count: 0,
      rules_last_error: '',
      scheduled_last_run_at: '',
      scheduled_last_error: '',
      created_at: '',
      updated_at: '',
    }
  }

  return {
    retention_enabled: row.retention_enabled ? 1 : 0,
    retention_days: clampRetentionDays(row.retention_days),
    retention_last_run_at: row.retention_last_run_at || '',
    retention_last_deleted_count: normalizeInt(row.retention_last_deleted_count, 0),
    retention_last_error: normalizeText(row.retention_last_error),
    rules_last_run_at: row.rules_last_run_at || '',
    rules_last_deleted_count: normalizeInt(row.rules_last_deleted_count, 0),
    rules_last_rule_count: normalizeInt(row.rules_last_rule_count, 0),
    rules_last_error: normalizeText(row.rules_last_error),
    scheduled_last_run_at: row.scheduled_last_run_at || '',
    scheduled_last_error: normalizeText(row.scheduled_last_error),
    created_at: row.created_at || '',
    updated_at: row.updated_at || '',
  }
}

function formatCleanupRuleRow(row) {
  if (!row || typeof row !== 'object') return null

  return {
    id: normalizeInt(row.id, 0),
    name: normalizeText(row.name),
    enabled: row.enabled ? 1 : 0,
    recipient: normalizeAddress(row.recipient),
    sender_contains: normalizeText(row.sender_contains),
    subject_contains: normalizeText(row.subject_contains),
    note: normalizeText(row.note),
    last_run_at: row.last_run_at || '',
    last_match_count: normalizeInt(row.last_match_count, 0),
    last_deleted_count: normalizeInt(row.last_deleted_count, 0),
    total_deleted_count: normalizeInt(row.total_deleted_count, 0),
    last_error: normalizeText(row.last_error),
    created_at: row.created_at || '',
    updated_at: row.updated_at || '',
  }
}

async function withGovernanceTables(operation) {
  try {
    return await operation()
  } catch (error) {
    const message = String(error?.message || '')
    if (/no such table: (?:mail_governance_settings|mail_cleanup_rules)\b/.test(message)) {
      throw new GovernanceTablesMissingError(message)
    }
    throw error
  }
}

function firstRowOrThrowMissingTable(statement) {
  return withGovernanceTables(() => statement.first())
}

function runOrThrowMissingTable(statement) {
  return withGovernanceTables(() => statement.run())
}

function allRowsOrThrowMissingTable(statement) {
  return withGovernanceTables(() => statement.all())
}

function normalizeGovernanceSettingsInput(input = {}) {
  const retentionEnabled =
    input?.retention_enabled === 0 || input?.retention_enabled === false ? 0 : 1

  return {
    retention_enabled: retentionEnabled,
    retention_days: clampRetentionDays(input?.retention_days),
  }
}

export function normalizeCleanupRuleInput(input = {}) {
  const enabled = input?.enabled === 0 || input?.enabled === false ? 0 : 1

  return {
    name: normalizeText(input?.name).slice(0, 80),
    enabled,
    recipient: normalizeAddress(input?.recipient).slice(0, 320),
    sender_contains: normalizeText(input?.sender_contains).slice(0, 160),
    subject_contains: normalizeText(input?.subject_contains).slice(0, 200),
    note: normalizeText(input?.note).slice(0, 300),
  }
}

export function hasCleanupRuleMatcher(rule) {
  return Boolean(rule?.recipient || rule?.sender_contains || rule?.subject_contains)
}

async function ensureGovernanceSettingsRow(env) {
  const now = new Date().toISOString()
  await runOrThrowMissingTable(
    env.DB.prepare(
      `INSERT OR IGNORE INTO mail_governance_settings (
        id,
        retention_enabled,
        retention_days,
        retention_last_run_at,
        retention_last_deleted_count,
        retention_last_error,
        rules_last_run_at,
        rules_last_deleted_count,
        rules_last_rule_count,
        rules_last_error,
        scheduled_last_run_at,
        scheduled_last_error,
        created_at,
        updated_at
      ) VALUES (1, 1, ?, '', 0, '', '', 0, 0, '', '', '', ?, ?)`
    ).bind(AUTO_CLEAN_DAYS, now, now)
  )
}

export async function readGovernanceSettings(env) {
  await ensureGovernanceSettingsRow(env)
  const row = await firstRowOrThrowMissingTable(
    env.DB.prepare(
      `SELECT ${GOVERNANCE_SETTINGS_FIELDS} FROM mail_governance_settings WHERE id = 1`
    )
  )
  return formatGovernanceSettingsRow(row)
}

export async function readEffectiveRetentionDays(env) {
  const settings = await readGovernanceSettings(env)
  return settings.retention_enabled ? settings.retention_days : 0
}

export async function updateGovernanceSettings(env, input = {}) {
  const current = await readGovernanceSettings(env)
  const next = normalizeGovernanceSettingsInput({
    retention_enabled: Object.prototype.hasOwnProperty.call(input, 'retention_enabled')
      ? input.retention_enabled
      : current.retention_enabled,
    retention_days: Object.prototype.hasOwnProperty.call(input, 'retention_days')
      ? input.retention_days
      : current.retention_days,
  })
  const updatedAt = new Date().toISOString()

  await runOrThrowMissingTable(
    env.DB.prepare(
      'UPDATE mail_governance_settings SET retention_enabled = ?, retention_days = ?, updated_at = ? WHERE id = 1'
    ).bind(next.retention_enabled, next.retention_days, updatedAt)
  )

  return readGovernanceSettings(env)
}

export async function updateEmptyRuleResults(env, ids, triggeredAt) {
  if (!ids.length) return
  await runOrThrowMissingTable(env.DB.prepare(
    `UPDATE mail_cleanup_rules SET last_run_at=?, last_match_count=0,
       last_deleted_count=0, last_error=''
     WHERE last_run_at<=? AND id IN (SELECT value FROM json_each(?))`
  ).bind(triggeredAt, triggeredAt, JSON.stringify(ids)))
}

export async function updateGovernanceRulesStatus(env, payload = {}) {
  const updatedAt = payload?.updated_at || new Date().toISOString()
  await runOrThrowMissingTable(
    env.DB.prepare(
      `INSERT INTO mail_governance_settings
         (id, retention_days, created_at, updated_at, rules_last_run_at,
          rules_last_deleted_count, rules_last_rule_count, rules_last_error)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         rules_last_run_at = excluded.rules_last_run_at,
         rules_last_deleted_count = excluded.rules_last_deleted_count,
         rules_last_rule_count = excluded.rules_last_rule_count,
         rules_last_error = excluded.rules_last_error
       WHERE mail_governance_settings.rules_last_run_at <= excluded.rules_last_run_at`
    ).bind(
      AUTO_CLEAN_DAYS, updatedAt, updatedAt,
      payload?.rules_last_run_at || updatedAt,
      normalizeInt(payload?.rules_last_deleted_count, 0),
      normalizeInt(payload?.rules_last_rule_count, 0),
      normalizeText(payload?.rules_last_error)
    )
  )
}

export async function updateGovernanceScheduledStatus(env, payload = {}) {
  const updatedAt = payload?.updated_at || new Date().toISOString()
  await runOrThrowMissingTable(
    env.DB.prepare(
      `UPDATE mail_governance_settings
       SET scheduled_last_run_at = ?,
           scheduled_last_error = ?
       WHERE id = 1 AND scheduled_last_run_at <= ?`
    ).bind(
      payload?.scheduled_last_run_at || '',
      normalizeText(payload?.scheduled_last_error),
      updatedAt
    )
  )
}

export async function listCleanupRules(env) {
  const out = await allRowsOrThrowMissingTable(
    env.DB.prepare(
      `SELECT ${CLEANUP_RULE_FIELDS}
       FROM mail_cleanup_rules
       ORDER BY enabled DESC, id ASC`
    )
  )

  return (out.results || []).map(formatCleanupRuleRow).filter(Boolean)
}

export async function countCleanupRules(env, options = {}) {
  const onlyEnabled = options?.onlyEnabled === true
  const row = await firstRowOrThrowMissingTable(
    onlyEnabled
      ? env.DB.prepare('SELECT COUNT(*) AS total FROM mail_cleanup_rules WHERE enabled = 1')
      : env.DB.prepare('SELECT COUNT(*) AS total FROM mail_cleanup_rules')
  )
  return normalizeInt(row?.total, 0)
}

export async function selectCleanupRuleById(env, id) {
  const row = await firstRowOrThrowMissingTable(
    env.DB.prepare(`SELECT ${CLEANUP_RULE_FIELDS} FROM mail_cleanup_rules WHERE id = ?`).bind(id)
  )
  return formatCleanupRuleRow(row)
}

export async function insertCleanupRule(env, input = {}) {
  const rule = normalizeCleanupRuleInput(input)
  const now = new Date().toISOString()

  const result = await runOrThrowMissingTable(
    env.DB.prepare(
      `INSERT INTO mail_cleanup_rules (
        name,
        enabled,
        recipient,
        sender_contains,
        subject_contains,
        note,
        last_run_at,
        last_match_count,
        last_deleted_count,
        total_deleted_count,
        last_error,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', 0, 0, 0, '', ?, ?)`
    ).bind(
      rule.name,
      rule.enabled,
      rule.recipient,
      rule.sender_contains,
      rule.subject_contains,
      rule.note,
      now,
      now
    )
  )

  return selectCleanupRuleById(env, result.meta.last_row_id)
}

export async function updateCleanupRule(env, id, next) {
  const updatedAt = new Date().toISOString()

  await runOrThrowMissingTable(
    env.DB.prepare(
      `UPDATE mail_cleanup_rules
       SET name = ?,
           enabled = ?,
           recipient = ?,
           sender_contains = ?,
           subject_contains = ?,
           note = ?,
           updated_at = ?
       WHERE id = ?`
    ).bind(
      next.name,
      next.enabled,
      next.recipient,
      next.sender_contains,
      next.subject_contains,
      next.note,
      updatedAt,
      id
    )
  )

  return selectCleanupRuleById(env, id)
}

export async function deleteCleanupRule(env, id) {
  return runOrThrowMissingTable(
    env.DB.prepare('DELETE FROM mail_cleanup_rules WHERE id = ?').bind(id)
  )
}

// The batch counter survives a failed finalization. Never infer zero from an exception.
export async function finishRun({ DB }, run, matched, status, error) {
  const finish = DB.prepare(`UPDATE mail_cleanup_runs SET finished_at=?, match_count=?, error=?,
    status=CASE WHEN ?='failed' AND deleted_count>0 THEN 'partial' ELSE ? END
    WHERE id=? RETURNING status, deleted_count`)
    .bind(new Date().toISOString(), matched, error, status, status, run.id)
  const summary = run.ruleId
    ? DB.prepare(`UPDATE mail_cleanup_rules SET
        (last_run_at,last_match_count,last_deleted_count,last_error) =
        (SELECT started_at, coalesce(match_count,0), deleted_count,error FROM mail_cleanup_runs WHERE id=?)
        WHERE id=? AND last_run_at<=?`).bind(run.id, run.ruleId, run.started)
    : DB.prepare(`UPDATE mail_governance_settings SET
        (retention_last_run_at,retention_last_deleted_count,retention_last_error) =
        (SELECT started_at,deleted_count,error FROM mail_cleanup_runs WHERE id=?)
        WHERE id=1 AND retention_last_run_at<=?`).bind(run.id, run.started)
  try {
    const [result] = await DB.batch([finish, summary])
    return { ...result.results[0], error }
  } catch {
    const row = await DB.prepare(`UPDATE mail_cleanup_runs SET status='interrupted',
      error='最近结果更新失败', finished_at=? WHERE id=? AND status='running' RETURNING deleted_count`)
      .bind(new Date().toISOString(), run.id).first().catch(() => null)
      ?? await DB.prepare('SELECT deleted_count FROM mail_cleanup_runs WHERE id=?').bind(run.id).first().catch(() => null)
    return { status: 'unknown', deleted_count: row?.deleted_count ?? null, error: '执行状态未确认，请核对删除明细' }
  }
}
