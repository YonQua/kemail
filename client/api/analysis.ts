import { apiFetch } from './client'
import type { AnalysisSummary, SenderBucket, TrendPoint } from './types'

export interface OpenApiSchema {
  $ref?: string
  const?: unknown
  oneOf?: OpenApiSchema[]
  type?: string | string[]
  description?: string
  enum?: unknown[]
  default?: unknown
  example?: unknown
  properties?: Record<string, OpenApiSchema>
  required?: string[]
  items?: OpenApiSchema
}

export interface OpenApiMediaType {
  schema?: OpenApiSchema
  example?: unknown
  examples?: Record<string, { summary?: string; value?: unknown }>
}

export interface OpenApiParameter {
  name: string
  in: string
  required?: boolean
  description?: string
  example?: unknown
  schema?: OpenApiSchema
}

export interface OpenApiOperation {
  summary?: string
  description?: string
  tags?: string[]
  parameters?: OpenApiParameter[]
  requestBody?: {
    required?: boolean
    description?: string
    content?: Record<string, OpenApiMediaType>
  }
  responses?: Record<string, OpenApiResponse>
}

export interface OpenApiResponse {
  $ref?: string
  description?: string
  'x-docs-action'?: string
  content?: Record<string, OpenApiMediaType>
}

export interface OpenApiDoc {
  info?: { title?: string; version?: string; description?: string }
  paths?: Record<string, Record<string, OpenApiOperation>>
  components?: {
    schemas?: Record<string, OpenApiSchema>
    responses?: Record<string, OpenApiResponse>
  }
}

export function getAnalysisSummary(token: string, signal?: AbortSignal, fresh = false) {
  return apiFetch<{ summary?: AnalysisSummary }>(token, `/api/analysis/summary${fresh ? '?fresh=1' : ''}`, { signal })
}

export function getAnalysisTrend(token: string, days: number, signal?: AbortSignal, fresh = false) {
  return apiFetch<{ trend?: { series?: TrendPoint[] } }>(
    token,
    `/api/analysis/trend?days=${days}${fresh ? '&fresh=1' : ''}`,
    { signal }
  )
}

export function getAnalysisSenders(token: string, days: number, limit = 6, signal?: AbortSignal, fresh = false) {
  return apiFetch<{ senders?: SenderBucket[] }>(
    token,
    `/api/analysis/senders?limit=${limit}&days=${days}${fresh ? '&fresh=1' : ''}`,
    { signal }
  )
}

export function getOpenApiSpec(token: string, mode: 'public' | 'admin', signal?: AbortSignal) {
  const path = mode === 'admin' ? '/api/admin/openapi' : '/api-docs-spec.json'
  return apiFetch<OpenApiDoc>(token, path, { signal })
}
