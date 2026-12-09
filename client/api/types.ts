export type TabId = 'inbox' | 'dashboard' | 'domains' | 'governance' | 'docs'

export interface TagRecord {
  id: number
  name: string
  recipient_count: number
}

export interface MailSummary {
  id: number
  recipient: string
  recipient_key?: string
  sender: string
  original_sender?: string | null
  original_recipient?: string | null
  subject: string
  preview?: string
  received_at: string
  is_read: number | boolean
  tag_ids?: number[]
}

export interface MailAttachment {
  filename?: string
  content_type?: string
  content_id?: string
  size?: number
}

export interface MailDetail extends MailSummary {
  parse_status?: string
  source_available?: boolean
  source_truncated?: boolean
  content?: {
    text?: string
    html?: string
    source?: string
  }
  attachments?: MailAttachment[]
  headers?: Array<{ key: string; value: string }>
}

export interface MailPageInfo {
  count?: number
  total_count?: number
  has_more?: boolean
  next_cursor?: string
}

export interface MailListResponse {
  ok: boolean
  unchanged?: boolean
  latest_id?: number
  permissions?: {
    admin?: boolean
  }
  messages?: MailSummary[]
  page_info?: MailPageInfo
}

export interface MailQuery {
  query: string
  from: string
  to: string
  subject: string
  sort: 'asc' | 'desc'
  unread: boolean
  tagId: string
  recipientDomain: string
}

export interface AnalysisSummary {
  totalReceived: number
  currentTotal: number
  todayReceived: number
  last7DaysReceived: number
  totalDeleted?: number
  todayDeleted?: number
  last7DaysDeleted?: number
  unread: number
  end: string
  historyStartDay: string
  retentionDays: number
  dayBucketTimezone: string
}

export interface TrendPoint {
  day: string
  total: number
  deleted?: number
}

export interface SenderBucket {
  sender: string
  total: number
}

export interface ManagedDomain {
  zone_id: string
  domain: string
  zone_status: string
  issuable_enabled: number
  last_synced_at?: string
  sync_error?: string
  note?: string
}

export interface GeneratedMailbox {
  address: string
  local_part: string
  domain: string
  issued_at: string
}

export interface GovernanceSettings {
  retention_enabled: boolean
  retention_days: number
}

export interface GovernanceStatus {
  retention: {
    enabled: number
    retention_days: number
    last_run_at: string
    last_deleted_count: number
    last_error: string
  }
  rules: {
    total_rules: number
    enabled_rules: number
    last_run_at: string
    last_deleted_count: number
    last_rule_count: number
    last_error: string
  }
  scheduled: {
    last_run_at: string
    last_error: string
  }
}

export interface CleanupRule {
  id: number
  name: string
  enabled: number
  recipient: string
  sender_contains: string
  subject_contains: string
  note: string
  last_run_at?: string
  last_match_count?: number
  last_deleted_count?: number
  total_deleted_count?: number
  last_error?: string
}

export interface Notice {
  id: number
  message: string
  tone: 'success' | 'error'
}
