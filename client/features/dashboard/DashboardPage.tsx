import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { getAnalysisSenders, getAnalysisSummary, getAnalysisTrend } from '../../api/analysis'
import { ApiError, extractDisplayName, formatDateFull } from '../../api/client'
import { getGovernanceStatus } from '../../api/governance'
import { EmptyState } from '../../components/ui'
import type {
  AnalysisSummary,
  GovernanceStatus,
  SenderBucket,
  TrendPoint,
} from '../../api/types'

Chart.register(
  BarController,
  BarElement,
  LinearScale,
  CategoryScale,
  DoughnutController,
  ArcElement,
  Tooltip,
  Legend
)

const SENDER_PALETTE = ['#059669', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#64748b']
const DAY_RANGES = [7, 14, 30] as const
type DayRange = (typeof DAY_RANGES)[number]

function formatNum(value = 0): string {
  return Number(value || 0).toLocaleString('zh-CN')
}

interface DashboardPageProps {
  token: string
  canAdmin: boolean
  theme: 'light' | 'dark'
  dirtyVersion: number
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DashboardPage({
  token,
  canAdmin,
  theme,
  dirtyVersion,
  onNotify,
}: DashboardPageProps) {
  const [days, setDays] = useState<DayRange>(14)
  const [summary, setSummary] = useState<AnalysisSummary | null>(null)
  const [trend, setTrend] = useState<TrendPoint[]>([])
  const [senders, setSenders] = useState<SenderBucket[]>([])
  const [governance, setGovernance] = useState<GovernanceStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)

  const trendCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const sendersCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const trendChartRef = useRef<Chart | null>(null)
  const sendersChartRef = useRef<Chart | null>(null)

  const loadStats = useCallback(async () => {
    setLoading(true)
    try {
      const requests: Array<Promise<unknown>> = [
        getAnalysisSummary(token),
        getAnalysisTrend(token, days),
        getAnalysisSenders(token, days, 6),
      ]
      if (canAdmin) {
        requests.push(getGovernanceStatus(token).catch(() => null))
      }

      const [summaryRes, trendRes, sendersRes, govRes] = (await Promise.all(requests)) as [
        { summary?: AnalysisSummary },
        { trend?: { series?: TrendPoint[] } },
        { senders?: SenderBucket[] },
        { status?: GovernanceStatus } | null | undefined,
      ]
      setSummary(summaryRes.summary || null)
      setTrend(trendRes.trend?.series || [])
      setSenders(sendersRes.senders || [])
      setGovernance(govRes?.status || null)
      setMigrationRequired(false)
    } catch (error) {
      const isMig =
        (error instanceof ApiError && error.code === 'METRICS_MIGRATION_REQUIRED') ||
        String((error as Error)?.message || '').includes('Metrics tables missing')
      setMigrationRequired(isMig)
      setTrend([])
      setSenders([])
      onNotify(
        isMig
          ? '数据看板统计尚未迁移，请先按 README 执行 D1 建表 SQL'
          : '统计数据加载失败',
        'error'
      )
    } finally {
      setLoading(false)
    }
  }, [canAdmin, days, onNotify, token])

  useEffect(() => {
    void loadStats()
  }, [dirtyVersion, loadStats])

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

  useEffect(() => {
    const isDark = theme === 'dark'
    const textColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.07)'
    const receiveColor = isDark ? '#10b981' : '#059669'
    const deleteColor = isDark ? '#f87171' : '#ef4444'

    if (trendChartRef.current) {
      trendChartRef.current.destroy()
      trendChartRef.current = null
    }
    if (trendCanvasRef.current) {
      trendChartRef.current = new Chart(trendCanvasRef.current, {
        type: 'bar',
        data: {
          labels: trend.map((item) => item.day.slice(5)),
          datasets: [
            {
              label: '每日收件',
              data: trend.map((item) => Number(item.total || 0)),
              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.65)' : 'rgba(5, 150, 105, 0.72)',
              hoverBackgroundColor: receiveColor,
              borderRadius: 4,
              maxBarThickness: 18,
              barPercentage: 0.85,
              categoryPercentage: 0.72,
            },
            {
              label: '每日删除',
              data: trend.map((item) => Number(item.deleted || 0)),
              backgroundColor: isDark ? 'rgba(248, 113, 113, 0.68)' : 'rgba(239, 68, 68, 0.72)',
              hoverBackgroundColor: deleteColor,
              borderRadius: 4,
              maxBarThickness: 18,
              barPercentage: 0.85,
              categoryPercentage: 0.72,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              position: 'top',
              align: 'end',
              labels: { color: textColor, boxWidth: 10, boxHeight: 10, font: { size: 12 } },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: textColor, font: { size: 11.5 } } },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              ticks: { color: textColor, precision: 0, font: { size: 11.5 } },
            },
          },
        },
      })
    }

    if (sendersChartRef.current) {
      sendersChartRef.current.destroy()
      sendersChartRef.current = null
    }
    if (sendersCanvasRef.current && senders.length > 0) {
      sendersChartRef.current = new Chart(sendersCanvasRef.current, {
        type: 'doughnut',
        data: {
          labels: senders.map((s) => (s.sender.includes('<') ? extractDisplayName(s.sender) : s.sender)),
          datasets: [
            {
              data: senders.map((s) => s.total),
              backgroundColor: SENDER_PALETTE,
              borderWidth: 0,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '72%',
          plugins: {
            legend: { display: false },
          },
        },
      })
    }

    return () => {
      trendChartRef.current?.destroy()
      trendChartRef.current = null
      sendersChartRef.current?.destroy()
      sendersChartRef.current = null
    }
  }, [senders, theme, trend])

  const totalCleaned = Math.max(
    0,
    Number(summary?.totalReceived || 0) - Number(summary?.currentTotal || 0)
  )

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>数据看板</h2>
            <p>
              {migrationRequired
                ? '数据看板统计表尚未初始化，请按 README 执行 D1 迁移脚本。'
                : summary?.end
                  ? `统计时间：${formatDateFull(summary.end)} · 按 ${summary.dayBucketTimezone || 'UTC'} 日聚合${summary.historyStartDay ? `（自 ${summary.historyStartDay} 起）` : ''}`
                  : '收件、清理与来源趋势概览'}
            </p>
          </div>
          <div className="page-actions">
            <div className="segmented" role="tablist" aria-label="统计周期">
              {DAY_RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  role="tab"
                  aria-selected={days === range}
                  className={days === range ? 'active' : ''}
                  onClick={() => setDays(range)}
                >
                  近 {range} 天
                </button>
              ))}
            </div>
            <button type="button" className="btn" onClick={() => void loadStats()} disabled={loading}>
              <RefreshCw size={14} />
              <span>{loading ? '刷新中…' : '刷新统计'}</span>
            </button>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">累计收件</div>
            <div className="kpi-value tabular">{formatNum(summary?.totalReceived)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">今日收件</div>
            <div className="kpi-value tabular" style={{ color: 'var(--accent-text)' }}>
              {formatNum(summary?.todayReceived)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">今日删除</div>
            <div className="kpi-value tabular" style={{ color: 'var(--danger)' }}>
              {formatNum(summary?.todayDeleted)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">近 7 天收件</div>
            <div className="kpi-value tabular">{formatNum(summary?.last7DaysReceived)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">当前活表 / 未读</div>
            <div className="kpi-value tabular">
              {formatNum(summary?.currentTotal)}
              <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-muted)', marginLeft: 6 }}>
                / {formatNum(summary?.unread)} 未读
              </span>
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">累计已清理</div>
            <div className="kpi-value tabular">{formatNum(totalCleaned)}</div>
          </div>
        </div>

        <div className="charts-grid">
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
        </div>

        {canAdmin && governance && (
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <ShieldCheck size={16} style={{ color: 'var(--accent-text)' }} />
              <h3 className="card-title" style={{ margin: 0 }}>最近自动清理摘要</h3>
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
