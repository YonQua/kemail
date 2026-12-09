import { apiFetch } from './client'
import type { AnalysisSummary, SenderBucket, TrendPoint } from './types'

export interface OpenApiOperation {
  summary?: string
  description?: string
  tags?: string[]
  responses?: Record<string, { description?: string }>
}

export interface OpenApiDoc {
  info?: { title?: string; version?: string; description?: string }
  paths?: Record<string, Record<string, OpenApiOperation>>
}

export function getAnalysisSummary(token: string) {
  return apiFetch<{ summary?: AnalysisSummary }>(token, '/api/analysis/summary')
}

export function getAnalysisTrend(token: string, days: number) {
  return apiFetch<{ trend?: { series?: TrendPoint[] } }>(
    token,
    `/api/analysis/trend?days=${days}`
  )
}

export function getAnalysisSenders(token: string, days: number, limit = 6) {
  return apiFetch<{ senders?: SenderBucket[] }>(
    token,
    `/api/analysis/senders?limit=${limit}&days=${days}`
  )
}

export function getOpenApiSpec(token: string, mode: 'public' | 'admin') {
  const path = mode === 'admin' ? '/api/admin/openapi' : '/api-docs-spec.json'
  return apiFetch<OpenApiDoc>(token, path)
}
