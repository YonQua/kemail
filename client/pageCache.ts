import type { OpenApiDoc } from './api/analysis'
import type { AnalysisSummary, GovernanceStatus, ManagedDomain, SenderBucket, TrendPoint } from './api/types'

export type DayRange = 7 | 14 | 30
type Stats = {
  summary: AnalysisSummary
  trend: TrendPoint[]
  senders: SenderBucket[]
  governance: GovernanceStatus | null
}

export interface PageCache {
  dashboard: { version?: number; days: DayRange; stats: Partial<Record<DayRange, Stats>> }
  governance: EventTarget
  domains: { rows?: ManagedDomain[]; events: EventTarget }
  docs: {
    mode: 'public' | 'admin'
    specs: Partial<Record<'public' | 'admin', OpenApiDoc>>
    expanded: Record<'public' | 'admin', Record<string, boolean>>
  }
}

export function createPageCache(): PageCache {
  return {
    dashboard: { days: 14, stats: {} },
    domains: { events: new EventTarget() },
    governance: new EventTarget(),
    docs: { mode: 'public', specs: {}, expanded: { public: {}, admin: {} } },
  }
}
