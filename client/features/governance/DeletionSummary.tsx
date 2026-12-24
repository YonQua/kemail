import { useEffect, useState } from 'react'
import { auditSummary, type AuditSummary, type Filters } from '../../api/governance'
import { formatDateFull } from '../../api/client'
import './audit.css'

export const sources: Record<string,string> = { rule:'规则清理', retention:'过期清理', single:'单封删除', batch:'批量删除', consume:'取信删除' }

export function useDeletionSummary(token: string, days: number, loading: boolean, enabled = true) {
  const [summary, setSummary] = useState<AuditSummary | null>()
  useEffect(() => {
    setSummary(undefined)
  }, [token, days, loading])
  useEffect(() => {
    if (!enabled && summary === null) setSummary(undefined)
    if (loading || !token || !enabled || summary !== undefined) return
    const controller = new AbortController()
    auditSummary(token, days, controller.signal).then(data => {
      if (!controller.signal.aborted) setSummary(data)
    }).catch(() => { if (!controller.signal.aborted) setSummary(null) })
    return () => controller.abort()
  }, [token, days, loading, enabled, summary])
  return loading ? undefined : summary
}

export function snapshot(summary: AuditSummary, from = summary.day) {
  return { from, to: summary.end, max_id: String(summary.max_id) }
}

export function DeletionSummary({ summary, days, open }: {
  summary?: AuditSummary | null, days: number, open: (filters: Filters) => void
}) {
  return <section className="audit card">
    <h3 className="card-title">{days === 1 ? '今日' : '近 ' + days + ' 天'}删除来源</h3>
    {summary ? <>
      <div className="audit-counts">
        {Object.entries({ '': '全部删除', ...sources }).map(([key,label]) =>
          <button key={key} onClick={() => open({ ...snapshot(summary), source:key })}>
            {label}<strong>{key ? summary.sources[key] ?? (summary.missing ? '—' : 0) : summary.total}</strong>
          </button>)}
      </div>
      <small>UTC 日 · 北京时间 08:00 起算 · 明细保留 30 天 · 审计开始于 {formatDateFull(summary.started)}
        {summary.missing > 0 && ' · 未归类 ' + summary.missing + ' 封（缺少明细）'}
        {summary.discrepancies.map(d => <span key={d.day} role="alert"> · {d.day} 对账异常，统计与明细相差 {Math.abs(d.difference)} 封</span>)}
      </small>
    </> : <p>{summary === null ? "来源统计加载失败，请刷新" : "正在读取统计…"}</p>}
  </section>
}
