import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Play, Plus, RefreshCw } from 'lucide-react'
import { ApiError, formatDateFull, formatDateShort } from '../../api/client'
import {
  deleteCleanupRule,
  getGovernanceSettings,
  getGovernanceStatus,
  listCleanupRules,
  runAllCleanupRules,
  runCleanupRule,
  runRetentionCleanup,
  updateCleanupRule,
  updateGovernanceSettings,
} from '../../api/governance'
import type { CleanupRule, GovernanceSettings, GovernanceStatus } from '../../api/types'
import { ConfirmDialog, SearchInput, useConfirmDialog } from '../../components/ui'
import { CleanupRuleDialog, EMPTY_RULE_DRAFT, type RuleDraft } from './CleanupRuleDialog'
import { CleanupRulesView, formatRuleConditions } from './CleanupRulesView'
import { RetentionPolicyCard } from './RetentionPolicyCard'

interface GovernancePageProps {
  token: string
  onInboxChanged: () => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

type RuleStatusFilter = 'all' | 'enabled' | 'disabled'

function getNextHourlyRunLabel(): string {
  const next = new Date()
  next.setMinutes(0, 0, 0)
  next.setHours(next.getHours() + 1)
  return formatDateShort(next.toISOString())
}

export function GovernancePage({ token, onInboxChanged, onNotify }: GovernancePageProps) {
  const [savedSettings, setSavedSettings] = useState<GovernanceSettings>({
    retention_enabled: true,
    retention_days: 3,
  })
  const [draftEnabled, setDraftEnabled] = useState(true)
  const [daysInput, setDaysInput] = useState('3')
  const [status, setStatus] = useState<GovernanceStatus | null>(null)
  const [rules, setRules] = useState<CleanupRule[]>([])
  const [loading, setLoading] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [runningRetention, setRunningRetention] = useState(false)
  const [runningAllRules, setRunningAllRules] = useState(false)
  const [runningRuleIds, setRunningRuleIds] = useState<Record<number, boolean>>({})
  const [togglingRuleIds, setTogglingRuleIds] = useState<Record<number, boolean>>({})

  const [ruleSearch, setRuleSearch] = useState('')
  const [ruleStatusFilter, setRuleStatusFilter] = useState<RuleStatusFilter>('all')
  const [editingDraft, setEditingDraft] = useState<RuleDraft | null>(null)
  const requestIdRef = useRef(0)
  const loadIdRef = useRef(0)
  const initializedRef = useRef(false)
  const hasUnsavedRetentionRef = useRef(false)
  const { confirm, dialogProps } = useConfirmDialog()

  const loadGovernance = useCallback(
    async (options: { syncDraft?: boolean } = {}) => {
      const reqId = ++requestIdRef.current
      const loadId = ++loadIdRef.current
      setLoading(true)
      try {
        const [settingsRes, statusRes, rulesRes] = await Promise.all([
          getGovernanceSettings(token),
          getGovernanceStatus(token),
          listCleanupRules(token),
        ])
        if (reqId !== requestIdRef.current) return
        if (settingsRes.settings) {
          const nextSettings: GovernanceSettings = {
            retention_enabled: Boolean(settingsRes.settings.retention_enabled),
            retention_days: Number(settingsRes.settings.retention_days || 3),
          }
          setSavedSettings(nextSettings)
          if (options.syncDraft || !initializedRef.current || !hasUnsavedRetentionRef.current) {
            setDraftEnabled(nextSettings.retention_enabled)
            setDaysInput(String(nextSettings.retention_days))
          }
          initializedRef.current = true
        }
        setStatus(statusRes.status || null)
        setRules(rulesRes.rules || [])
        setMigrationRequired(false)
      } catch (error) {
        if (reqId !== requestIdRef.current) return
        const isMig =
          (error instanceof ApiError && error.code === 'GOVERNANCE_MIGRATION_REQUIRED') ||
          String((error as Error)?.message || '').includes('Governance tables missing')
        setMigrationRequired(isMig)
        onNotify(
          isMig ? '邮件治理表尚未迁移，请先执行 D1 建表 SQL' : '治理数据加载失败',
          'error'
        )
      } finally {
        if (loadId === loadIdRef.current) setLoading(false)
      }
    },
    [onNotify, token]
  )

  useEffect(() => {
    void loadGovernance()
  }, [loadGovernance])

  const enabledRulesCount = useMemo(
    () => rules.filter((r) => Boolean(r.enabled)).length,
    [rules]
  )
  const disabledRulesCount = rules.length - enabledRulesCount

  const filteredRules = useMemo(() => {
    const kw = ruleSearch.trim().toLowerCase()
    return rules.filter((rule) => {
      if (ruleStatusFilter === 'enabled' && !rule.enabled) return false
      if (ruleStatusFilter === 'disabled' && rule.enabled) return false
      if (!kw) return true
      const haystack = [
        rule.name,
        rule.recipient,
        rule.sender_contains,
        rule.subject_contains,
        rule.note,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(kw)
    })
  }, [rules, ruleSearch, ruleStatusFilter])

  const parsedDays = Number(daysInput)
  const isDaysValid =
    daysInput.trim() !== '' &&
    Number.isInteger(parsedDays) &&
    parsedDays >= 1 &&
    parsedDays <= 365
  const hasUnsavedRetention =
    draftEnabled !== savedSettings.retention_enabled ||
    String(savedSettings.retention_days) !== daysInput.trim()
  hasUnsavedRetentionRef.current = hasUnsavedRetention

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault()
    if (!isDaysValid) {
      onNotify('保留天数须为 1 ~ 365 之间的整数', 'error')
      return
    }
    requestIdRef.current += 1
    setSavingSettings(true)
    try {
      const payload = { retention_enabled: draftEnabled, retention_days: parsedDays }
      await updateGovernanceSettings(token, payload)
      setSavedSettings(payload)
      setDraftEnabled(payload.retention_enabled)
      setDaysInput(String(parsedDays))
      onNotify('自动保留策略已保存', 'success')
      await loadGovernance({ syncDraft: true })
    } catch (err) {
      onNotify(`保存失败: ${(err as Error).message}`, 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleRunRetention = () => {
    const unsavedHint = hasUnsavedRetention
      ? '（注意：表单中的未保存修改不会生效，本次将按已保存的策略执行）'
      : ''
    confirm({
      title: '执行过期邮件清理',
      description: `立即按已保存的保留策略（保留最近 ${savedSettings.retention_days} 天）清理过期邮件吗？已删除的邮件不可恢复。${unsavedHint}`,
      confirmLabel: '立即清理',
      tone: 'danger',
      onConfirm: async () => {
        setRunningRetention(true)
        try {
          const data = await runRetentionCleanup(token)
          const deleted = data.result?.deleted_count || 0
          onNotify(
            deleted > 0
              ? `过期清理完成，已删除 ${deleted} 封过期邮件`
              : '过期清理完成，当前没有超过保留天数的邮件',
            'success'
          )
          onInboxChanged()
          await loadGovernance()
        } catch (err) {
          onNotify(`执行失败: ${(err as Error).message}`, 'error')
        } finally {
          setRunningRetention(false)
        }
      },
    })
  }

  const handleRunAllRules = () => {
    confirm({
      title: '执行全部已启用清理规则',
      description: `即将依次执行当前已启用的 ${enabledRulesCount} 条清理规则，命中的邮件将被永久删除且不可恢复。是否继续？`,
      confirmLabel: `执行 ${enabledRulesCount} 条规则`,
      tone: 'danger',
      onConfirm: async () => {
        setRunningAllRules(true)
        try {
          const data = await runAllCleanupRules(token)
          const deleted = data.result?.deleted_count || 0
          onNotify(
            deleted > 0
              ? `规则清理完成（执行 ${enabledRulesCount} 条规则），共删除 ${deleted} 封邮件`
              : `规则清理完成（执行 ${enabledRulesCount} 条规则），未命中可删除邮件`,
            'success'
          )
          onInboxChanged()
          await loadGovernance()
        } catch (err) {
          onNotify(`执行失败: ${(err as Error).message}`, 'error')
        } finally {
          setRunningAllRules(false)
        }
      },
    })
  }

  const handleRunSingleRule = (rule: CleanupRule) => {
    const conds = formatRuleConditions(rule).join(' · ') || '无条件'
    confirm({
      title: `执行规则「${rule.name}」`,
      description: `将按条件（${conds}）扫描并永久删除命中邮件，是否立即执行？`,
      confirmLabel: '立即执行',
      tone: 'danger',
      onConfirm: async () => {
        setRunningRuleIds((prev) => ({ ...prev, [rule.id]: true }))
        try {
          const data = await runCleanupRule(token, rule.id)
          const deleted = data.result?.deleted_count || 0
          onNotify(
            deleted > 0
              ? `规则「${rule.name}」执行完成，删除 ${deleted} 封邮件`
              : `规则「${rule.name}」执行完成，未命中邮件`,
            'success'
          )
          onInboxChanged()
          await loadGovernance()
        } catch (err) {
          onNotify(`规则执行失败: ${(err as Error).message}`, 'error')
        } finally {
          setRunningRuleIds((prev) => ({ ...prev, [rule.id]: false }))
        }
      },
    })
  }

  const handleToggleRule = async (rule: CleanupRule) => {
    if (togglingRuleIds[rule.id]) return
    const nextEnabled = !rule.enabled
    requestIdRef.current += 1
    setTogglingRuleIds((prev) => ({ ...prev, [rule.id]: true }))
    try {
      await updateCleanupRule(token, rule.id, {
        name: rule.name,
        enabled: nextEnabled,
        recipient: rule.recipient || '',
        sender_contains: rule.sender_contains || '',
        subject_contains: rule.subject_contains || '',
        note: rule.note || '',
      })
      setRules((prev) =>
        prev.map((item) => (item.id === rule.id ? { ...item, enabled: nextEnabled ? 1 : 0 } : item))
      )
      onNotify(`规则「${rule.name}」已${nextEnabled ? '启用' : '停用'}`, 'success')
    } catch (err) {
      onNotify(`状态更新失败: ${(err as Error).message}`, 'error')
    } finally {
      setTogglingRuleIds((prev) => ({ ...prev, [rule.id]: false }))
    }
  }

  const handleDeleteRule = (rule: CleanupRule) => {
    confirm({
      title: '删除清理规则',
      description: `确定删除清理规则「${rule.name}」吗？此操作不可撤销。`,
      confirmLabel: '确认删除',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await deleteCleanupRule(token, rule.id)
          onNotify('规则已删除', 'success')
          await loadGovernance()
        } catch (err) {
          onNotify(`删除失败: ${(err as Error).message}`, 'error')
        }
      },
    })
  }

  const openEditRule = (rule: CleanupRule) => {
    setEditingDraft({
      id: rule.id,
      name: rule.name,
      enabled: Boolean(rule.enabled),
      recipient: rule.recipient || '',
      sender_contains: rule.sender_contains || '',
      subject_contains: rule.subject_contains || '',
      note: rule.note || '',
    })
  }

  const nextHourlyRun = useMemo(
    () => getNextHourlyRunLabel(),
    [status?.retention?.last_run_at]
  )
  const isBusyAction = runningRetention || runningAllRules || savingSettings

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>邮件治理</h2>
            <p>配置全局自动保留天数与自定义批量清理规则，定时任务按小时自动执行。</p>
          </div>
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void loadGovernance()}
              disabled={loading || isBusyAction}
            >
              <RefreshCw size={14} className={loading ? 'ui-spin' : undefined} />
              <span>{loading ? '刷新中…' : '刷新'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={migrationRequired}
              onClick={() => setEditingDraft(EMPTY_RULE_DRAFT)}
            >
              <Plus size={14} />
              <span>新建规则</span>
            </button>
          </div>
        </div>

        {migrationRequired ? (
          <div className="card">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              邮件治理相关表尚未初始化，请按 README 中的 D1 迁移文档建表后刷新。
            </p>
          </div>
        ) : (
          <>
            <RetentionPolicyCard
              draftEnabled={draftEnabled}
              savedEnabled={savedSettings.retention_enabled}
              daysInput={daysInput}
              isDaysValid={isDaysValid}
              savingSettings={savingSettings}
              runningRetention={runningRetention}
              runningAllRules={runningAllRules}
              status={status}
              nextHourlyRun={nextHourlyRun}
              onDraftEnabledChange={setDraftEnabled}
              onDaysInputChange={setDaysInput}
              onSubmit={handleSaveSettings}
              onRunRetention={handleRunRetention}
            />

            <div className="gov-rules-header">
              <div className="gov-rules-title-row">
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>
                    自定义清理规则 <span className="tabular">({rules.length})</span>
                  </h3>
                  {status?.rules?.last_run_at && (
                    <div style={{ marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                      最近规则执行：{formatDateFull(status.rules.last_run_at)} · 共删除{' '}
                      <strong className="tabular">{status.rules.last_deleted_count || 0}</strong> 封
                      {status.rules.last_error ? ` · 异常：${status.rules.last_error}` : ''}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleRunAllRules}
                  disabled={runningAllRules || runningRetention || enabledRulesCount === 0}
                  title={enabledRulesCount === 0 ? '当前没有已启用的清理规则' : undefined}
                >
                  <Play size={13} />
                  <span>
                    {runningAllRules
                      ? '执行中…'
                      : `执行全部启用规则 (${enabledRulesCount})`}
                  </span>
                </button>
              </div>

              {rules.length > 0 && (
                <div className="gov-rules-filter-bar">
                  <SearchInput
                    value={ruleSearch}
                    onChange={setRuleSearch}
                    placeholder="搜索规则名称、收件人、发件人或主题…"
                  />
                  <div className="segmented" role="tablist" aria-label="规则状态筛选">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ruleStatusFilter === 'all'}
                      className={ruleStatusFilter === 'all' ? 'active' : ''}
                      onClick={() => setRuleStatusFilter('all')}
                    >
                      全部 ({rules.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ruleStatusFilter === 'enabled'}
                      className={ruleStatusFilter === 'enabled' ? 'active' : ''}
                      onClick={() => setRuleStatusFilter('enabled')}
                    >
                      已启用 ({enabledRulesCount})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ruleStatusFilter === 'disabled'}
                      className={ruleStatusFilter === 'disabled' ? 'active' : ''}
                      onClick={() => setRuleStatusFilter('disabled')}
                    >
                      已停用 ({disabledRulesCount})
                    </button>
                  </div>
                </div>
              )}
            </div>

            <CleanupRulesView
              rules={filteredRules}
              totalRulesCount={rules.length}
              loading={loading}
              runningAllRules={runningAllRules}
              runningRuleIds={runningRuleIds}
              togglingRuleIds={togglingRuleIds}
              onRunRule={handleRunSingleRule}
              onEditRule={openEditRule}
              onToggleRule={(rule) => void handleToggleRule(rule)}
              onDeleteRule={handleDeleteRule}
              onClearFilters={() => {
                setRuleSearch('')
                setRuleStatusFilter('all')
              }}
            />
          </>
        )}

        {editingDraft && (
          <CleanupRuleDialog
            token={token}
            initialDraft={editingDraft}
            onSaved={async (isEdit) => {
              setEditingDraft(null)
              onNotify(isEdit ? '规则已更新' : '规则已创建', 'success')
              await loadGovernance()
            }}
            onClose={() => setEditingDraft(null)}
            onNotify={onNotify}
          />
        )}

        <ConfirmDialog {...dialogProps} />
      </div>
    </div>
  )
}
