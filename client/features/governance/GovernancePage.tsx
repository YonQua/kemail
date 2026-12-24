import type { AuditView, Filters } from '../../api/governance'
import { DeletionSummary, snapshot, useDeletionSummary } from './DeletionSummary'
import { AuditList } from './AuditList'
import type { PageCache } from '../../pageCache'
import { usePageRead, usePageReload } from '../../hooks/usePageRead'
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react'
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
import { PageSkeleton, ConfirmDialog, SearchInput, useConfirmDialog } from '../../components/ui'
import { CleanupRuleDialog, EMPTY_RULE_DRAFT, type RuleDraft } from './CleanupRuleDialog'
import { CleanupRulesView, formatRuleConditions } from './CleanupRulesView'
import { RetentionPolicyCard } from './RetentionPolicyCard'

interface GovernancePageProps {
  initialFilters?: Filters
  cache: PageCache['governance']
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

export function GovernancePage({ initialFilters, cache, token, onInboxChanged, onNotify }: GovernancePageProps) {
  const { begin: beginRead } = usePageRead()
  const [savedSettings, setSavedSettings] = useState<GovernanceSettings | null>(null)
  const [draftEnabled, setDraftEnabled] = useState(true)
  const [daysInput, setDaysInput] = useState('3')
  const [status, setStatus] = useState<GovernanceStatus | null>(null)
  const [view, setView] = useState<AuditView>(initialFilters
    ? { type: 'deletions', filters: initialFilters } : { type: 'overview' })
  const open = (filters: Filters) => setView({ type: 'deletions', filters })
  const [rules, setRules] = useState<CleanupRule[]>([])
  const [settingsReady, setSettingsReady] = useState(false)
  const [rulesReady, setRulesReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const summary = useDeletionSummary(token, 1, loading)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [runningRetention, setRunningRetention] = useState(false)
  const [runningAllRules, setRunningAllRules] = useState(false)
  const [runningRuleIds, setRunningRuleIds] = useState<Record<number, boolean>>({})
  const [togglingRuleIds, setTogglingRuleIds] = useState<Record<number, boolean>>({})

  const [ruleSearch, setRuleSearch] = useState('')
  const [ruleStatusFilter, setRuleStatusFilter] = useState<RuleStatusFilter>('all')
  const [editingDraft, setEditingDraft] = useState<RuleDraft | null>(null)
  const hasUnsavedRetentionRef = useRef(false)
  const { confirm, dialogProps } = useConfirmDialog()

  const loadGovernance = useCallback(
    async () => {
      const signal = beginRead()
      if (signal.aborted) return
      setSettingsReady(false)
      setRulesReady(false)
      setLoading(true)
      try {
        const [settingsRes, statusRes, rulesRes] = await Promise.allSettled([
          getGovernanceSettings(token, signal),
          getGovernanceStatus(token, signal),
          listCleanupRules(token, signal),
        ])
        if (signal.aborted) return
        setStatus(statusRes.status === 'fulfilled' ? statusRes.value.status ?? null : null)
        if (rulesRes.status === 'fulfilled' && Array.isArray(rulesRes.value.rules)) {
          setRules(rulesRes.value.rules)
          setRulesReady(true)
        }
        if (settingsRes.status === 'rejected') throw settingsRes.reason
        const settings = settingsRes.value.settings
        if (!settings || ![true, false, 0, 1].includes(settings.retention_enabled) ||
            !Number.isInteger(settings.retention_days) || settings.retention_days < 1 || settings.retention_days > 365) {
          throw new Error('Invalid retention settings')
        }
        const nextSettings: GovernanceSettings = {
          retention_enabled: Boolean(settings.retention_enabled),
          retention_days: settings.retention_days,
        }
        setSettingsReady(true)
        setSavedSettings(nextSettings)
        if (!hasUnsavedRetentionRef.current) {
          setDraftEnabled(nextSettings.retention_enabled)
          setDaysInput(String(nextSettings.retention_days))
        }
        if (rulesRes.status === 'rejected') throw rulesRes.reason
        if (!Array.isArray(rulesRes.value.rules)) throw new Error('Invalid rules')
        if (statusRes.status === 'rejected') onNotify('清理统计暂不可用', 'error')
        setMigrationRequired(false)
      } catch (error) {
        if (signal.aborted) return
        const isMig =
          (error instanceof ApiError && error.code === 'GOVERNANCE_MIGRATION_REQUIRED') ||
          String((error as Error)?.message || '').includes('Governance tables missing')
        setMigrationRequired(isMig)
        onNotify(
          isMig ? '邮件治理表尚未迁移，请对照 schema.sql 核对 D1 表结构' : '治理数据加载失败',
          'error'
        )
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [beginRead, onNotify, token]
  )

  const invalidate = usePageReload(cache, loadGovernance)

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

  async function performCleanup(
    execute: () => ReturnType<typeof runRetentionCleanup>,
    setBusy: (busy: boolean) => void,
    success: (deleted: number) => string
  ) {
    setBusy(true)
    try {
      const { result } = await execute()
      const failures = result.errors?.length || Number(!!result.error)
      if (result.skipped) {
        onNotify(result.error || '保留策略已停用，本次未执行清理')
      } else if (failures) {
        onNotify(`清理出现 ${failures} 项异常，已删除 ${result.deleted_count} 封，请查看执行记录`, 'error')
      } else {
        onNotify(success(result.deleted_count), 'success')
      }
    } catch (err) {
      onNotify(`执行失败: ${(err as Error).message}`, 'error')
    } finally {
      setBusy(false)
      onInboxChanged()
      invalidate()
    }
  }

  const parsedDays = Number(daysInput)
  const isDaysValid =
    daysInput.trim() !== '' &&
    Number.isInteger(parsedDays) &&
    parsedDays >= 1 &&
    parsedDays <= 365
  const hasUnsavedRetention = !!savedSettings && (
    draftEnabled !== savedSettings.retention_enabled ||
    String(savedSettings.retention_days) !== daysInput.trim()
  )
  hasUnsavedRetentionRef.current = hasUnsavedRetention

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault()
    if (!savedSettings || savingSettings || runningRetention) return
    if (!isDaysValid) {
      onNotify('保留天数须为 1 ~ 365 之间的整数', 'error')
      return
    }
    setSavingSettings(true)
    try {
      const payload = { retention_enabled: draftEnabled, retention_days: parsedDays }
      await updateGovernanceSettings(token, payload)
      setSavedSettings(payload)
      setDraftEnabled(payload.retention_enabled)
      setDaysInput(String(parsedDays))
      onNotify('自动保留策略已保存', 'success')
      invalidate()
    } catch (err) {
      onNotify(`保存失败: ${(err as Error).message}`, 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleRunRetention = () => {
    if (!savedSettings || savingSettings) return
    const unsavedHint = hasUnsavedRetention
      ? '（注意：表单中的未保存修改不会生效，本次将按已保存的策略执行）'
      : ''
    confirm({
      title: '执行过期邮件清理',
      description: `立即按已保存的保留策略（保留最近 ${savedSettings.retention_days} 天）清理过期邮件吗？已删除的邮件不可恢复。${unsavedHint}`,
      confirmLabel: '立即清理',
      tone: 'danger',
      onConfirm: () => performCleanup(
        () => runRetentionCleanup(token, savedSettings),
        setRunningRetention,
        deleted => deleted > 0
          ? `过期清理完成，已删除 ${deleted} 封过期邮件`
          : '过期清理完成，当前没有超过保留天数的邮件'
      ),
    })
  }

  const handleRunAllRules = () => {
    confirm({
      title: '执行全部已启用清理规则',
      description: `即将依次执行当前已启用的 ${enabledRulesCount} 条清理规则，命中的邮件将被永久删除且不可恢复。是否继续？`,
      confirmLabel: `执行 ${enabledRulesCount} 条规则`,
      tone: 'danger',
      onConfirm: () => performCleanup(
        () => runAllCleanupRules(token, rules),
        setRunningAllRules,
        deleted => deleted > 0
          ? `规则清理完成（执行 ${enabledRulesCount} 条规则），共删除 ${deleted} 封邮件`
          : `规则清理完成（执行 ${enabledRulesCount} 条规则），未命中可删除邮件`
      ),
    })
  }

  const handleRunSingleRule = (rule: CleanupRule) => {
    const conds = formatRuleConditions(rule).join(' · ') || '无条件'
    confirm({
      title: `执行规则「${rule.name}」`,
      description: `将按条件（${conds}）扫描并永久删除命中邮件，是否立即执行？`,
      confirmLabel: '立即执行',
      tone: 'danger',
      onConfirm: () => performCleanup(
        () => runCleanupRule(token, rule),
        busy => setRunningRuleIds(prev => ({ ...prev, [rule.id]: busy })),
        deleted => deleted > 0
          ? `规则「${rule.name}」执行完成，删除 ${deleted} 封邮件`
          : `规则「${rule.name}」执行完成，未命中邮件`
      ),
    })
  }

  const handleToggleRule = async (rule: CleanupRule) => {
    if (togglingRuleIds[rule.id]) return
    const nextEnabled = !rule.enabled
    setTogglingRuleIds((prev) => ({ ...prev, [rule.id]: true }))
    try {
      const result = await updateCleanupRule(token, rule.id, {
        name: rule.name,
        enabled: nextEnabled,
        recipient: rule.recipient || '',
        sender_contains: rule.sender_contains || '',
        subject_contains: rule.subject_contains || '',
        note: rule.note || '',
      })
      const updated = result.rule
      if (updated) setRules(current => current.map(item => item.id === rule.id ? updated : item))
      invalidate()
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
          invalidate()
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
  const isBusyAction = runningRetention || runningAllRules || savingSettings ||
    Object.values(togglingRuleIds).some(Boolean) || Object.values(runningRuleIds).some(Boolean)
  const rulesLocked = isBusyAction || loading || !rulesReady

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>邮件清理</h2>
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
              disabled={migrationRequired || !savedSettings || rulesLocked}
              onClick={() => setEditingDraft(EMPTY_RULE_DRAFT)}
            >
              <Plus size={14} />
              <span>新建规则</span>
            </button>
          </div>
        </div>

        <DeletionSummary days={1} summary={summary} open={open}/>
        <div className="segmented" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflow: 'auto' }}>
          {(['overview','runs','deletions'] as const).map((type,i) =>
            <button key={type} className={view.type === type ? 'active' : ''} aria-pressed={view.type === type}
              onClick={() => setView(type === 'overview' ? {type} : {type, filters:{}})}>
              {['清理策略与规则','执行记录','删除明细'][i]}
            </button>)}
        </div>
        {view.type !== 'overview' ? <AuditList view={view} token={token} refresh={loading} navigate={setView}/> : migrationRequired ? (
          <div className="card">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              邮件治理相关表尚未初始化，请对照 schema.sql 核对 D1 表结构
            </p>
          </div>
        ) : !savedSettings ? (
          loading ? <PageSkeleton /> : <div className="card" role="alert">无法读取清理配置，请点击刷新重试。</div>
        ) : (
          <>
            <fieldset className="gov-controls" disabled={!settingsReady || isBusyAction}>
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
            </fieldset>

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
                  disabled={rulesLocked || enabledRulesCount === 0}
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

            {!loading && !rulesReady && <div role="alert">规则列表未确认，请刷新后再操作。</div>}
            <fieldset className="gov-controls" disabled={rulesLocked}>
              <CleanupRulesView
                rules={filteredRules}
                summary={summary ?? undefined}
                onToday={id => summary && open({ ...snapshot(summary), rule_id: String(id) })}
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
            </fieldset>
          </>
        )}

        {editingDraft && (
          <CleanupRuleDialog
            token={token}
            initialDraft={editingDraft}
            onSaved={async (isEdit) => {
              setEditingDraft(null)
              onNotify(isEdit ? '规则已更新' : '规则已创建', 'success')
              invalidate()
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
