import { memo, useMemo } from 'react'
import { extractDisplayName, formatDateShort } from '../../api/client'
import type { MailSummary } from '../../api/types'

function decodePreviewEntities(text?: string): string {
  if (!text) return '暂无预览文本…'
  return text
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&rsquo;', '’')
    .replaceAll('&lsquo;', '‘')
    .replaceAll('&rdquo;', '”')
    .replaceAll('&ldquo;', '“')
    .replaceAll('&mdash;', '—')
    .replaceAll('&ndash;', '–')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

interface MailListItemProps {
  mail: MailSummary
  active: boolean
  selected: boolean
  canAdmin: boolean
  tagMap: Map<number, string>
  onOpen: (mail: MailSummary) => void
  onToggleSelect: (id: number) => void
}

export const MailListItem = memo(function MailListItem({
  mail,
  active,
  selected,
  canAdmin,
  tagMap,
  onOpen,
  onToggleSelect,
}: MailListItemProps) {
  const unread = !mail.is_read
  const senderLabel = useMemo(
    () => mail.original_sender || extractDisplayName(mail.sender),
    [mail.original_sender, mail.sender]
  )
  const previewText = useMemo(() => decodePreviewEntities(mail.preview), [mail.preview])
  const mailTags = useMemo(() => {
    if (!mail.tag_ids?.length) return []
    const items: Array<{ id: number; name: string }> = []
    for (const id of mail.tag_ids) {
      const name = tagMap.get(id)
      if (name) items.push({ id, name })
    }
    return items
  }, [mail.tag_ids, tagMap])

  return (
    <div
      role="button"
      tabIndex={0}
      className={`mail-card${active ? ' active' : ''}${selected ? ' selected' : ''}${unread ? ' unread' : ''}`}
      onClick={() => onOpen(mail)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onOpen(mail)
        }
      }}
    >
      <div className="mail-card-check" onClick={(e) => e.stopPropagation()}>
        {canAdmin && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(mail.id)}
            aria-label={`选择邮件 ${mail.subject || '无主题'}`}
          />
        )}
        {unread && <span className="unread-dot" title="未读" />}
      </div>

      <div className="mail-card-body">
        <div className="mail-card-top">
          <span className="mail-sender">{senderLabel}</span>
          <span className="mail-time tabular">
            {unread && <span className="unread-pill">未读</span>}
            <span>{formatDateShort(mail.received_at)}</span>
          </span>
        </div>
        <div className="mail-subject">{mail.subject || '无主题'}</div>
        <div className="mail-preview">{previewText}</div>
        {mailTags.length > 0 && (
          <div className="mail-card-tags">
            {mailTags.map((tag) => (
              <span
                key={tag.id}
                className="chip chip-neutral"
                style={{ padding: '1px 6px', fontSize: 11 }}
              >
                {tag.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
