import { DeletionSummary, snapshot, useDeletionSummary } from '../governance/DeletionSummary'
import type { PageCache } from '../../pageCache'
import { usePageRead } from '../../hooks/usePageRead'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { getAnalysisSenders, getAnalysisSummary, getAnalysisTrend } from '../../api/analysis'
import { ApiError, extractDisplayName, formatDateFull } from '../../api/client'
import { getGovernanceStatus } from '../../api/governance'
import { EmptyState, PageSkeleton, Skeleton } from '../../components/ui'
import { SENDER_PALETTE, useDashboardCharts } from './useDashboardCharts'

const DAY_RANGES = [7, 14, 30] as const

function formatNum(value = 0): string {
  return Number(value || 0).toLocaleString('zh-CN')
}

interface DashboardPageProps {
  openAudit: (filters: Record<string,string>) => void
  cache: PageCache['dashboard']
  token: string
  canAdmin: boolean
  theme: 'light' | 'dark'
  dirtyVersion: number
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DashboardPage({
  cache, openAudit,
  token,
  canAdmin,
  theme,
  dirtyVersion,
  onNotify,
}: DashboardPageProps) {
  const [days, setDays] = useState(cache.days)
  const { begin: beginRead } = usePageRead(days)
  const [stats, setStats] = useState(cache.stats[days])
  const { summary, trend = [], senders = [], governance } = stats ?? {}
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const audit = useDeletionSummary(canAdmin ? token : '', 1, loading)
  const period = useDeletionSummary(canAdmin ? token : '', days, loading, expanded)
  const [migrationRequired, setMigrationRequired] = useState(false)

  const { trendCanvasRef, sendersCanvasRef } = useDashboardCharts({ trend, senders, theme })

  const loadStats = useCallback(async (fresh = false) => {
    const signal = beginRead()
    setLoading(true)
    try {
      const [summaryRes, trendRes, sendersRes, govRes] = await Promise.all([
        getAnalysisSummary(token, signal, fresh),
        getAnalysisTrend(token, days, signal, fresh),
        getAnalysisSenders(token, days, 6, signal, fresh),
        canAdmin ? getGovernanceStatus(token, signal).catch(() => null) : null,
      ])
      if (signal.aborted) return
      if (!summaryRes.summary || !trendRes.trend?.series || !sendersRes.senders) throw new Error('Incomplete statistics')
      const next = {
        summary: summaryRes.summary,
        trend: trendRes.trend.series,
        senders: sendersRes.senders,
        governance: govRes?.status ?? null,
      }
      cache.version = dirtyVersion
      cache.stats[days] = next
      setStats(next)
      setMigrationRequired(false)
    } catch (error) {
      if (signal.aborted) return
      const isMig =
        (error instanceof ApiError && error.code === 'METRICS_MIGRATION_REQUIRED') ||
        String((error as Error)?.message || '').includes('Metrics tables missing')
      setMigrationRequired(isMig)
      if (isMig) {
        cache.stats = {}
        setStats(undefined)
      }
      onNotify(
        isMig
          ? '报表统计尚未迁移，请对照 schema.sql 核对 D1 表结构'
          : '统计数据加载失败',
        'error'
      )
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [beginRead, cache, canAdmin, days, dirtyVersion, onNotify, token])

  useEffect(() => {
    void loadStats(dirtyVersion !== (cache.version ?? 0))
  }, [cache, dirtyVersion, loadStats])

  const trendStats = useMemo(() => {
    const receivedSum = trend.reduce((acc, item) => acc + Number(item.total || 0), 0)
    const deletedSum = trend.reduce((acc, item) => acc + Number(item.deleted || 0), 0)
    const peak = trend.reduce((max, item) => Math.max(max, Number(item.total || 0)), 0)
    const avg = trend.length ? Math.round(receivedSum / trend.length) : 0
    return { receivedSum, deletedSum, peak, avg }
  }, [trend])

  const senderTotal = useMemo(
    () => senders.reduce((acc, item) => acc + Number(item.total || 0), 0),
    [senders]
  )

  const showKpiSkeleton = loading && !summary

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>数据报表</h2>
            <p>
              {migrationRequired
                ? '数据看板统计表尚未初始化，请对照 schema.sql 核对 D1 表结构'
                : summary?.end
                  ? `统计时间：${formatDateFull(summary.end)} · 按 ${summary.dayBucketTimezone || 'UTC'} 日聚合 · 北京时间 08:00 起算${summary.historyStartDay ? `（自 ${summary.historyStartDay} 起）` : ''}`
                  : '收件、清理与来源趋势概览'}
            </p>
          </div>
          <div className="page-actions dashboard-actions">
            <div className="segmented" role="tablist" aria-label="统计周期">
              {DAY_RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  role="tab"
                  aria-selected={days === range}
                  className={days === range ? 'active' : ''}
                  onClick={() => {
                    if (range === days) return
                    cache.days = range
                    setStats(cache.stats[range])
                    setLoading(true)
                    setExpanded(false)
                    setDays(range)
                  }}
                >
                  近 {range} 天
                </button>
              ))}
            </div>
            <button type="button" className="btn" onClick={() => void loadStats(true)} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'ui-spin' : undefined} />
              <span>{loading ? '刷新中…' : '刷新统计'}</span>
            </button>
          </div>
        </div>

        {!stats && !loading ? (
          !migrationRequired && <div role="alert">统计加载失败，请刷新重试。</div>
        ) : <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">累计收件</div>
            <div className="kpi-value tabular">
              {showKpiSkeleton ? <Skeleton height={28} width="55%" /> : formatNum(summary?.totalReceived)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">今日收件</div>
            <div className="kpi-value tabular" style={{ color: 'var(--accent-text)' }}>
              {showKpiSkeleton ? <Skeleton height={28} width="45%" /> : formatNum(summary?.todayReceived)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">今日删除 {canAdmin && <button className="btn btn-sm btn-ghost" disabled={!audit} onClick={() => audit && openAudit(snapshot(audit, audit.today))}>查看明细</button>}</div>
            <div className="kpi-value tabular" style={{ color: 'var(--danger)' }}>
              {showKpiSkeleton ? <Skeleton height={28} width="45%" /> : formatNum(audit?.todayTotal ?? summary?.todayDeleted)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">近 7 天收件</div>
            <div className="kpi-value tabular">
              {showKpiSkeleton ? <Skeleton height={28} width="55%" /> : formatNum(summary?.last7DaysReceived)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">当前存量 / 未读</div>
            <div className="kpi-value tabular">
              {showKpiSkeleton ? (
                <Skeleton height={28} width="70%" />
              ) : (
                <>
                  {formatNum(summary?.currentTotal)}
                  <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-muted)', marginLeft: 6 }}>
                    / {formatNum(summary?.unread)} 未读
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">累计删除（已记录）</div>
            <div className="kpi-value tabular">
              {showKpiSkeleton ? <Skeleton height={28} width="55%" /> : formatNum(summary?.totalDeleted)}
            </div>
          </div>
        </div>}

        {canAdmin && stats && <>
          <DeletionSummary summary={audit} days={1} open={openAudit}/>
          <button type="button" className="btn btn-ghost" aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}>
            {expanded ? '收起' : '查看'}近 {days} 天删除来源分析
          </button>
          {expanded && <DeletionSummary summary={period} days={days} open={openAudit}/>}
        </>}
        {!stats ? loading && <PageSkeleton /> : <div className="charts-grid">
          <div className="card">
            <div className="chart-card-head">
              <h3 className="card-title" style={{ margin: 0 }}>近 {days} 天收件与删除趋势</h3>
              <div className="dashboard-summary-strip tabular">
                <span>区间收件 <strong>{formatNum(trendStats.receivedSum)}</strong></span>
                <span>区间删除 <strong>{formatNum(trendStats.deletedSum)}</strong></span>
                <span>日均 <strong>{formatNum(trendStats.avg)}</strong></span>
                <span>峰值 <strong>{formatNum(trendStats.peak)}</strong></span>
              </div>
            </div>
            <div className="chart-canvas-wrap" style={{ height: 290 }}>
              <canvas ref={trendCanvasRef} />
            </div>
          </div>

          <div className="card">
            <h3 className="card-title">近 {days} 天 Top 发件人</h3>
            {senders.length === 0 ? (
              <EmptyState
                compact
                title="暂无发件人统计数据"
                style={{ height: 270 }}
              />
            ) : (
              <div className="senders-layout">
                <div className="senders-donut-wrap">
                  <canvas ref={sendersCanvasRef} />
                </div>
                <div className="sender-rank-list">
                  {senders.map((item, idx) => {
                    const label = item.sender.includes('<')
                      ? extractDisplayName(item.sender)
                      : item.sender
                    const pct = senderTotal > 0 ? Math.round((item.total / senderTotal) * 100) : 0
                    const color = SENDER_PALETTE[idx % SENDER_PALETTE.length]
                    return (
                      <div key={item.sender} className="sender-rank-item">
                        <div className="sender-rank-top">
                          <span className="sender-rank-name">
                            <span className="sender-color-dot" style={{ background: color }} />
                            <span className="mono">{label}</span>
                          </span>
                          <span className="sender-rank-num tabular">
                            <strong>{formatNum(item.total)}</strong>
                            <span>({pct}%)</span>
                          </span>
                        </div>
                        <div className="sender-bar-track">
                          <div
                            className="sender-bar-fill"
                            style={{ width: `${Math.max(3, pct)}%`, background: color }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>}

        {canAdmin && governance && (
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <ShieldCheck size={16} style={{ color: 'var(--accent-text)' }} />
              <h3 className="card-title" style={{ margin: 0 }}>最近清理摘要</h3>
            </div>
            <div className="governance-mini-grid">
              <div className="governance-mini-item">
                <div className="kpi-label">过期保留策略</div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  {governance.retention.enabled ? `保留 ${governance.retention.retention_days} 天` : '已关闭'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  最近删除 <strong className="tabular">{formatNum(governance.retention.last_deleted_count)}</strong> 封
                  {governance.retention.last_run_at ? ` · ${formatDateFull(governance.retention.last_run_at)}` : ''}
                </div>
              </div>
              <div className="governance-mini-item">
                <div className="kpi-label">自定义清理规则</div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  已启用 {governance.rules.enabled_rules} / {governance.rules.total_rules} 条
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  最近删除 <strong className="tabular">{formatNum(governance.rules.last_deleted_count)}</strong> 封
                  {governance.rules.last_run_at ? ` · ${formatDateFull(governance.rules.last_run_at)}` : ''}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
