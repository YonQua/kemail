import type { MailQuery, MailSummary } from '../../api/types'

export const PAGE_SIZE = 50

export const DEFAULT_QUERY: MailQuery = {
  query: '',
  from: '',
  to: '',
  subject: '',
  sort: 'desc',
  unread: false,
  tagId: '',
  recipientDomain: '',
}

export function buildListPath(
  query: MailQuery,
  options: { cursor?: string; limit?: number; afterId?: number | null; includeTotal?: boolean } = {}
): string {
  const params = new URLSearchParams()
  params.set('limit', String(options.limit || PAGE_SIZE))
  if (query.from) params.set('from', query.from)
  if (query.to) params.set('to', query.to)
  if (query.subject) params.set('subject', query.subject)
  if (query.query) params.set('q', query.query)
  if (query.unread) params.set('unread', '1')
  if (query.tagId) params.set('tag_id', query.tagId)
  if (query.recipientDomain) params.set('recipient_domain', query.recipientDomain)
  params.set('sort', query.sort)
  if (options.cursor) {
    params.set('cursor', options.cursor)
  }
  if (options.includeTotal === false) {
    params.set('include_total', '0')
  }
  if (options.afterId != null) {
    params.set('after_id', String(options.afterId))
  }
  return `/api/admin/messages?${params.toString()}`
}

export function mergeById(existing: MailSummary[], incoming: MailSummary[]): MailSummary[] {
  const seen = new Set<number>()
  const merged: MailSummary[] = []
  for (const item of [...existing, ...incoming]) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  return merged
}
