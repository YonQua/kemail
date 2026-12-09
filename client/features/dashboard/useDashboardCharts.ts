import { useEffect, useRef } from 'react'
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
import { extractDisplayName } from '../../api/client'
import type { SenderBucket, TrendPoint } from '../../api/types'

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

export const SENDER_PALETTE = ['#059669', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#64748b']

interface UseDashboardChartsOptions {
  trend: TrendPoint[]
  senders: SenderBucket[]
  theme: 'light' | 'dark'
}

export function useDashboardCharts({ trend, senders, theme }: UseDashboardChartsOptions) {
  const trendCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const sendersCanvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const isDark = theme === 'dark'
    const textColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.07)'
    const receiveColor = isDark ? '#10b981' : '#059669'
    const deleteColor = isDark ? '#f87171' : '#ef4444'

    if (!trendCanvasRef.current) return
    const chart = new Chart(trendCanvasRef.current, {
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
    return () => chart.destroy()
  }, [theme, trend])

  useEffect(() => {
    if (!sendersCanvasRef.current || senders.length === 0) return
    const chart = new Chart(sendersCanvasRef.current, {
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
    return () => chart.destroy()
  }, [senders, theme])

  return { trendCanvasRef, sendersCanvasRef }
}
