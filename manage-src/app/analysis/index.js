// Global charts
let trendChartInstance = null
let sendersChartInstance = null
export const STATS_REFRESH_INTERVAL_MS = 20 * 1000
export function createDefaultStatsState() {
  return {
    totalReceived: 0,
    currentTotal: 0,
    todayReceived: 0,
    last7DaysReceived: 0,
    unread: 0,
    starred: 0,
    end: '',
    historyStartDay: '',
    retentionDays: 0,
    dayBucketTimezone: 'UTC',
  }
}


function createDefaults() {
  return {
    stats: createDefaultStatsState(),
    statsNeedsRefresh: false,
    statsLastLoadedAt: 0,
    statsMigrationRequired: false,
  }
}

export function createAnalysisState() {
  return {
    statsRequestToken: 0,

    resetAnalysisState() {
      this.statsRequestToken += 1
      Object.assign(this, createDefaults())
    },

    ...createDefaults(),
    // --- Dashboard & Charts --- //

    get statsTimeLabel() {
      if (!this.stats.end) return '统计时间: -'
      return `统计时间: ${this.formatDateWithTimeZone(this.stats.end)}`
    },

    get statsScopeLabel() {
      if (this.statsMigrationRequired) {
        return '数据看板统计尚未迁移，请先按 README 执行 D1 建表与 bootstrap SQL。'
      }
      const retentionDays = Number(this.stats.retentionDays || 0)
      const retentionLabel = retentionDays > 0 ? `最近 ${retentionDays} 天活表` : '当前活表'
      const timezone = this.stats.dayBucketTimezone || 'UTC'
      if (!this.stats.historyStartDay) {
        return `历史统计按 ${timezone} 日聚合，当前暂未形成历史数据；当前保留/未读/星标基于${retentionLabel}。`
      }
      return `历史统计按 ${timezone} 日聚合，自 ${this.stats.historyStartDay} 起累计；当前保留/未读/星标基于${retentionLabel}。`
    },

    markStatsDirty() {
      this.statsRequestToken += 1
      this.statsNeedsRefresh = true
    },

    async refreshStatsAfterMutation() {
      this.markStatsDirty()
      if (this.isDashboardTab) {
        await this.fetchStats()
      }
    },

    async fetchStats() {
      const generation = this.authGeneration
      const requestToken = ++this.statsRequestToken
      try {
        const [summaryData, trendData, senderData] = await Promise.all([
          this.apiFetch('/api/analysis/summary'),
          this.apiFetch('/api/analysis/trend?days=14'),
          this.apiFetch('/api/analysis/senders?limit=5&days=14'),
        ])
        if (generation !== this.authGeneration || requestToken !== this.statsRequestToken) return

        const s = summaryData.summary || {}
        this.stats = {
          totalReceived: s.totalReceived || 0,
          currentTotal: s.currentTotal || 0,
          todayReceived: s.todayReceived || 0,
          last7DaysReceived: s.last7DaysReceived || 0,
          unread: s.unread || 0,
          starred: s.starred || 0,
          end: String(s.end || ''),
          historyStartDay: String(s.historyStartDay || ''),
          retentionDays: Number(s.retentionDays || 0),
          dayBucketTimezone: String(s.dayBucketTimezone || 'UTC'),
        }
        this.statsMigrationRequired = false
        this.statsLastLoadedAt = Date.now()
        this.statsNeedsRefresh = false

        this.renderCharts(trendData.trend?.series || [], senderData.senders || [])
      } catch (e) {
        if (generation !== this.authGeneration || requestToken !== this.statsRequestToken) return
        const migrationRequired =
          e?.code === 'METRICS_MIGRATION_REQUIRED' ||
          String(e?.message || '').includes('Metrics tables missing')
        this.renderCharts([], [])
        this.statsLastLoadedAt = Date.now()
        this.statsNeedsRefresh = !migrationRequired
        this.statsMigrationRequired = migrationRequired
        this.showError(
          migrationRequired
            ? '数据看板统计尚未迁移，请先执行 README 中的 D1 建表与 bootstrap SQL'
            : '统计数据加载失败'
        )
      }
    },

    renderCharts(trendSeries, sendersList) {
      const isDark =
        document.documentElement.className.includes('dark') ||
        (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
      // Chart colors aware of dark mode
      const txtColor = isDark ? '#94a3b8' : '#64748b'
      const gridColor = isDark ? 'rgba(145,171,196,0.1)' : 'rgba(148,163,184,0.1)'
      const primaryColor = '#10b981'

      // Render Trend Chart
      const trendCtx = document.getElementById('trendChart')
      if (trendCtx) {
        if (trendChartInstance) trendChartInstance.destroy()
        trendChartInstance = new Chart(trendCtx, {
          type: 'line',
          data: {
            labels: trendSeries.map((s) => s.day.slice(5)),
            datasets: [
              {
                label: '收件量',
                data: trendSeries.map((s) => s.total),
                borderColor: primaryColor,
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                borderWidth: 2,
                pointRadius: 4,
                pointBackgroundColor: primaryColor,
                fill: true,
                tension: 0.3,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { grid: { color: gridColor }, ticks: { color: txtColor } },
              y: {
                beginAtZero: true,
                grid: { color: gridColor },
                ticks: { color: txtColor, stepSize: 1 },
              },
            },
          },
        })
      }

      // Render Senders Chart
      const sendersCtx = document.getElementById('sendersChart')
      if (sendersCtx) {
        if (sendersChartInstance) {
          sendersChartInstance.destroy()
          sendersChartInstance = null
        }

        if (sendersList.length === 0) {
          const context = sendersCtx.getContext('2d')
          context?.clearRect(0, 0, sendersCtx.width, sendersCtx.height)
          return
        }

        sendersChartInstance = new Chart(sendersCtx, {
          type: 'doughnut',
          data: {
            labels: sendersList.map((s) => this.formatSenderBucketLabel(s.sender)),
            datasets: [
              {
                data: sendersList.map((s) => s.total),
                backgroundColor: ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#64748b'],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: {
              legend: {
                position: 'right',
                labels: { color: txtColor, font: { size: 11 }, boxWidth: 12 },
              },
            },
          },
        })
      }
    },

  }
}
