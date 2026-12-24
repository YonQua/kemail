import type { AuditSummary } from '../../api/governance'
import { formatDateFull } from '../../api/client'
import { Pencil, Play, Power, Trash2 } from 'lucide-react'
import type { CleanupRule } from '../../api/types'
import { TableRowsSkeleton } from '../../components/ui'

export function formatRuleConditions(rule: CleanupRule): string[] {
  return [
    rule.recipient ? `收件人=${rule.recipient}` : '',
    rule.sender_contains ? `发件人含"${rule.sender_contains}"` : '',
    rule.subject_contains ? `主题含"${rule.subject_contains}"` : '',
  ].filter(Boolean)
}

interface CleanupRulesViewProps {
  summary?: AuditSummary
  onToday: (id:number) => void
  rules: CleanupRule[]
  totalRulesCount: number
  loading: boolean
  runningAllRules: boolean
  runningRuleIds: Record<number, boolean>
  togglingRuleIds: Record<number, boolean>
  onRunRule: (rule: CleanupRule) => void
  onEditRule: (rule: CleanupRule) => void
  onToggleRule: (rule: CleanupRule) => void
  onDeleteRule: (rule: CleanupRule) => void
  onClearFilters: () => void
}

export function CleanupRulesView({
  rules, summary, onToday,
  totalRulesCount,
  loading,
  runningAllRules,
  runningRuleIds,
  togglingRuleIds,
  onRunRule,
  onEditRule,
  onToggleRule,
  onDeleteRule,
  onClearFilters,
}: CleanupRulesViewProps) {
  const renderEmpty = () =>
    totalRulesCount === 0 ? (
      '暂无清理规则'
    ) : (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          justifyContent: 'center',
        }}
      >
        <span>未找到匹配的清理规则</span>
        <button type="button" className="btn btn-sm" onClick={onClearFilters}>
          清空筛选
        </button>
      </span>
    )

  return (
    <>
      <div className="table-wrap gov-rules-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>规则名称</th>
              <th>匹配条件</th>
              <th>状态</th>
              <th>删除数量 / 最近执行</th>
              <th style={{ textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && totalRulesCount === 0 ? (
              <TableRowsSkeleton rows={4} columns={5} />
            ) : rules.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                  {renderEmpty()}
                </td>
              </tr>
            ) : (
              rules.map((rule) => {
                const conds = formatRuleConditions(rule)
                const isRuleRunning = Boolean(runningRuleIds[rule.id])
                const isRuleToggling = Boolean(togglingRuleIds[rule.id])
                return (
                  <tr key={rule.id}>
                    <td style={{ fontWeight: 500 }}>
                      <div>{rule.name}</div>
                      {rule.note && (
                        <div
                          style={{
                            fontSize: 11.5,
                            fontWeight: 400,
                            color: 'var(--text-muted)',
                            marginTop: 2,
                          }}
                        >
                          {rule.note}
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {conds.join(' · ') || '无条件'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`chip ${rule.enabled ? 'chip-green' : 'chip-neutral'}`}
                        style={{ border: 'none', cursor: isRuleToggling ? 'wait' : 'pointer' }}
                        disabled={isRuleToggling}
                        title={rule.enabled ? '点击停用规则' : '点击启用规则'}
                        onClick={() => onToggleRule(rule)}
                      >
                        {isRuleToggling ? '切换中…' : rule.enabled ? '已启用' : '已停用'}
                      </button>
                    </td>
                    <td className="tabular" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      <RuleCounts rule={rule} summary={summary} onToday={onToday}/>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="立即执行规则"
                          disabled={isRuleRunning || runningAllRules}
                          onClick={() => onRunRule(rule)}
                        >
                          <Play size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          title="编辑规则"
                          onClick={() => onEditRule(rule)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-icon"
                          title="删除规则"
                          onClick={() => onDeleteRule(rule)}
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

      <div className="gov-rules-cards">
        {loading && totalRulesCount === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
            加载规则中…
          </div>
        ) : rules.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
            {renderEmpty()}
          </div>
        ) : (
          rules.map((rule) => {
            const conds = formatRuleConditions(rule)
            const isRuleRunning = Boolean(runningRuleIds[rule.id])
            const isRuleToggling = Boolean(togglingRuleIds[rule.id])
            return (
              <div key={rule.id} className="gov-rule-card">
                <div className="gov-rule-card-head">
                  <div className="gov-rule-card-title">{rule.name}</div>
                  <span className={`chip ${rule.enabled ? 'chip-green' : 'chip-neutral'}`}>
                    {rule.enabled ? '已启用' : '已停用'}
                  </span>
                </div>

                <div className="gov-rule-card-conds">
                  {conds.length > 0 ? (
                    conds.map((cond, idx) => (
                      <span key={idx} className="gov-cond-pill">
                        {cond}
                      </span>
                    ))
                  ) : (
                    <span className="gov-cond-empty">无匹配条件</span>
                  )}
                </div>

                {rule.note && <div className="gov-rule-card-note">{rule.note}</div>}

                <div className="gov-rule-card-foot">
                  <span className="gov-rule-card-stats tabular">
                    <RuleCounts rule={rule} summary={summary} onToday={onToday}/>
                  </span>
                  <div className="gov-rule-card-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={isRuleRunning || runningAllRules}
                      onClick={() => onRunRule(rule)}
                    >
                      <Play size={12} />
                      <span>{isRuleRunning ? '执行中' : '执行'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onEditRule(rule)}
                    >
                      <Pencil size={12} />
                      <span>编辑</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={isRuleToggling}
                      onClick={() => onToggleRule(rule)}
                    >
                      <Power size={12} />
                      <span>{isRuleToggling ? '…' : rule.enabled ? '停用' : '启用'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-icon"
                      style={{ width: 28, height: 28 }}
                      title="删除规则"
                      aria-label="删除规则"
                      onClick={() => onDeleteRule(rule)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </>
  )
}

function RuleCounts({ rule, summary, onToday }: Pick<CleanupRulesViewProps, 'summary' | 'onToday'> & {rule: CleanupRule}) {
  const count = summary?.rules[rule.id] ?? (summary && !summary.missing ? 0 : '—')
  return <>
    <button type="button" className="btn btn-ghost btn-sm" disabled={!summary} onClick={() => onToday(rule.id)}>今日 {count}</button>
    · 累计 {rule.total_deleted_count ?? '—'}
    <br/>{rule.last_run_at ? <>
      {formatDateFull(rule.last_run_at)}<br/>
      {rule.last_error
        ? <span className="gov-inline-error">异常 · {rule.last_error}</span>
        : <>命中 {rule.last_match_count ?? '—'}</>}
      {' · '}删除 {rule.last_deleted_count ?? '—'}
    </> : '尚未执行'}
  </>
}
