import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Pencil, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { ApiError, formatDateFull } from '../../api/client'
import {
  deleteCleanupRule,
  getGovernanceSettings,
  getGovernanceStatus,
  listCleanupRules,
  runAllCleanupRules,
  runCleanupRule,
  runRetentionCleanup,
  updateGovernanceSettings,
} from '../../api/governance'
import type { CleanupRule, GovernanceSettings, GovernanceStatus } from '../../api/types'
import { ConfirmDialog, TableRowsSkeleton, useConfirmDialog } from '../../components/ui'
import { CleanupRuleDialog, EMPTY_RULE_DRAFT, type RuleDraft } from './CleanupRuleDialog'

interface GovernancePageProps {
  token: string
  onInboxChanged: () => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function GovernancePage({ token, onInboxChanged, onNotify }: GovernancePageProps) {
  const [settings, setSettings] = useState<GovernanceSettings>({
    retention_enabled: true,
    retention_days: 3,
  })
  const [status, setStatus] = useState<GovernanceStatus | null>(null)
  const [rules, setRules] = useState<CleanupRule[]>([])
  const [loading, setLoading] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [runningRetention, setRunningRetention] = useState(false)
  const [runningAllRules, setRunningAllRules] = useState(false)

  const [editingDraft, setEditingDraft] = useState<RuleDraft | null>(null)
  const { confirm, dialogProps } = useConfirmDialog()

  const loadGovernance = useCallback(async () => {
    setLoading(true)
    try {
      const [settingsRes, statusRes, rulesRes] = await Promise.all([
        getGovernanceSettings(token),
        getGovernanceStatus(token),
        listCleanupRules(token),
      ])
      if (settingsRes.settings) {
        setSettings({
          retention_enabled: Boolean(settingsRes.settings.retention_enabled),
          retention_days: Number(settingsRes.settings.retention_days || 3),
        })
      }
      setStatus(statusRes.status || null)
      setRules(rulesRes.rules || [])
      setMigrationRequired(false)
    } catch (error) {
      const isMig =
        (error instanceof ApiError && error.code === 'GOVERNANCE_MIGRATION_REQUIRED') ||
        String((error as Error)?.message || '').includes('Governance tables missing')
      setMigrationRequired(isMig)
      onNotify(
        isMig ? '邮件治理表尚未迁移，请先执行 D1 建表 SQL' : '治理数据加载失败',
        'error'
      )
    } finally {
      setLoading(false)
    }
  }, [onNotify, token])

  useEffect(() => {
    void loadGovernance()
  }, [loadGovernance])

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault()
    setSavingSettings(true)
    try {
      await updateGovernanceSettings(token, settings)
      onNotify('自动保留策略已保存', 'success')
      await loadGovernance()
    } catch (err) {
      onNotify(`保存失败: ${(err as Error).message}`, 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleRunRetention = () => {
    confirm({
      title: '执行过期邮件清理',
      description: `立即按当前保留策略（${settings.retention_days} 天）清理过期邮件吗？已删除的邮件不可恢复。`,
      confirmLabel: '立即清理',
      tone: 'danger',
      onConfirm: async () => {
        setRunningRetention(true)
        try {
          const data = await runRetentionCleanup(token)
          onNotify(`过期清理完成，删除 ${data.deleted_count || 0} 封邮件`, 'success')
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
      title: '执行全部清理规则',
      description: '立即执行全部已启用的清理规则吗？命中的邮件将被永久删除。',
      confirmLabel: '立即执行',
      tone: 'danger',
      onConfirm: async () => {
        setRunningAllRules(true)
        try {
          const data = await runAllCleanupRules(token)
          onNotify(`规则清理完成，共删除 ${data.deleted_count || 0} 封邮件`, 'success')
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
    confirm({
      title: '执行清理规则',
      description: `立即执行规则「${rule.name}」吗？命中的邮件将被永久删除。`,
      confirmLabel: '立即执行',
      tone: 'danger',
      onConfirm: async () => {
        try {
          const data = await runCleanupRule(token, rule.id)
          onNotify(`规则执行完成，删除 ${data.deleted_count || 0} 封邮件`, 'success')
          onInboxChanged()
          await loadGovernance()
        } catch (err) {
          onNotify(`规则执行失败: ${(err as Error).message}`, 'error')
        }
      },
    })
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

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>邮件治理</h2>
            <p>配置全局自动保留天数与自定义批量清理规则，定时任务按小时自动执行。</p>
          </div>
          <div className="page-actions">
            <button type="button" className="btn" onClick={() => void loadGovernance()} disabled={loading}>
              <RefreshCw size={14} />
              <span>刷新</span>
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
            <form className="card" onSubmit={handleSaveSettings}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                <h3 className="card-title" style={{ margin: 0 }}>自动保留策略</h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleRunRetention()}
                  disabled={runningRetention}
                >
                  <Play size={13} />
                  <span>{runningRetention ? '执行中…' : '立即清理过期邮件'}</span>
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={settings.retention_enabled}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, retention_enabled: e.target.checked }))
                    }
                  />
                  <span>启用自动过期清理</span>
                </label>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <span>保留天数</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="input tabular"
                    style={{ width: 90 }}
                    value={settings.retention_days}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        retention_days: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                  />
                </label>

                <button type="submit" className="btn btn-primary btn-sm" disabled={savingSettings}>
                  {savingSettings ? '保存中…' : '保存策略'}
                </button>
              </div>

              {status?.retention?.last_run_at && (
                <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
                  最近执行：{formatDateFull(status.retention.last_run_at)} · 删除 {status.retention.last_deleted_count} 封
                </p>
              )}
            </form>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>自定义清理规则 ({rules.length})</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleRunAllRules()}
                disabled={runningAllRules || rules.length === 0}
              >
                <Play size={13} />
                <span>{runningAllRules ? '执行中…' : '执行全部启用规则'}</span>
              </button>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>规则名称</th>
                    <th>匹配条件</th>
                    <th>状态</th>
                    <th>最近结果</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && rules.length === 0 ? (
                    <TableRowsSkeleton rows={4} columns={5} />
                  ) : rules.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                        暂无清理规则
                      </td>
                    </tr>
                  ) : (
                    rules.map((rule) => {
                      const conds = [
                        rule.recipient && `收件人=${rule.recipient}`,
                        rule.sender_contains && `发件人含"${rule.sender_contains}"`,
                        rule.subject_contains && `主题含"${rule.subject_contains}"`,
                      ].filter(Boolean)
                      return (
                        <tr key={rule.id}>
                          <td style={{ fontWeight: 500 }}>{rule.name}</td>
                          <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                            {conds.join(' · ') || '无条件'}
                          </td>
                          <td>
                            <span className={`chip ${rule.enabled ? 'chip-green' : 'chip-neutral'}`}>
                              {rule.enabled ? '已启用' : '已停用'}
                            </span>
                          </td>
                          <td className="tabular" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            命中 {rule.last_match_count || 0} · 删除 {rule.last_deleted_count || 0}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', gap: 4 }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="执行规则"
                                onClick={() => void handleRunSingleRule(rule)}
                              >
                                <Play size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="编辑规则"
                                onClick={() =>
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
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-icon"
                                title="删除规则"
                                onClick={() => void handleDeleteRule(rule)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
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
