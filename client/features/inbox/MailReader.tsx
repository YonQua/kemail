import { memo, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileText,
  Filter,
  Image as ImageIcon,
  MailOpen,
  Paperclip,
  ImageOff,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import {
  copyToClipboard,
  extractEmailAddress,
  formatBytes,
  formatDateFull,
} from '../../api/client'
import type { MailDetail, MailSummary, TagRecord } from '../../api/types'
import { hasRemoteMediaUrls, MailHtmlFrame } from '../../components/MailHtmlFrame'
import { EmptyState, MailReaderSkeleton } from '../../components/ui'

interface MailReaderProps {
  activeMail: MailSummary | null
  detail: MailDetail | null
  loading: boolean
  mobileOpen: boolean
  canAdmin: boolean
  tags: TagRecord[]
  tagBusy: boolean
  onCloseMobile: () => void
  onFilterAddress: (field: 'from' | 'to', address: string) => void
  onDeleteMail: (mail: MailDetail) => void
  onCreateCleanupRule?: (mail: MailDetail) => void
  onAddTag: (mailId: number, name: string) => Promise<boolean>
  onRemoveTag: (mailId: number, tagId: number) => Promise<void>
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

type RenderMode = 'html' | 'text' | 'source'

function parseStatusLabel(status?: string) {
  if (status === 'parsed') return null
  if (status === 'parsed_source_truncated') return { label: '已解析，原文未保存', tone: 'chip-green' }
  if (status === 'parse_skipped_source_truncated') return { label: '已跳过解析，原文未保存', tone: 'chip-warning' }
  if (status === 'too_large') return { label: '超大邮件', tone: 'chip-warning' }
  if (status === 'parse_skipped') return { label: '已跳过解析', tone: 'chip-warning' }
  return { label: status || '未知状态', tone: 'chip-neutral' }
}

export const MailReader = memo(function MailReader({
  activeMail,
  detail,
  loading,
  mobileOpen,
  canAdmin,
  tags,
  tagBusy,
  onCloseMobile,
  onFilterAddress,
  onDeleteMail,
  onCreateCleanupRule,
  onAddTag,
  onRemoveTag,
  onNotify,
}: MailReaderProps) {
  const [renderMode, setRenderMode] = useState<RenderMode>('text')
  const [allowRemoteForId, setAllowRemoteForId] = useState<number | null>(null)
  const [tagInput, setTagInput] = useState('')
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false)
  const tagSuggestionsId = useId()

  const currentDetail =
    !loading && detail && activeMail && detail.id === activeMail.id ? detail : null

  useEffect(() => {
    setTagInput('')
    setMobileDetailsOpen(false)
    if (!currentDetail) return
    setRenderMode(currentDetail.content?.html ? 'html' : 'text')
  }, [activeMail?.id, currentDetail?.id, currentDetail?.content?.html])

  const copyValue = async (value: string, label: string) => {
    try {
      await copyToClipboard(value)
      onNotify(`${label}已复制`, 'success')
    } catch {
      onNotify('复制失败，请手动选择复制', 'error')
    }
  }

  const handleTagSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!activeMail) return
    const name = tagInput.trim()
    if (!name) return
    const ok = await onAddTag(activeMail.id, name)
    if (ok) setTagInput('')
  }

  const mailTagRecords = useMemo(
    () => tags.filter((tag) => activeMail?.tag_ids?.includes(tag.id)),
    [activeMail?.tag_ids, tags]
  )
  const suggestedTags = useMemo(
    () => tags.filter((tag) => !activeMail?.tag_ids?.includes(tag.id)),
    [activeMail?.tag_ids, tags]
  )
  const statusBadge = parseStatusLabel(currentDetail?.parse_status)
  const senderDisplay = currentDetail?.original_sender || currentDetail?.sender || ''
  const senderAddress = currentDetail?.original_sender || extractEmailAddress(currentDetail?.sender)
  const recipientDisplay = currentDetail?.original_recipient || currentDetail?.recipient || ''
  const showHtml = Boolean(renderMode === 'html' && currentDetail?.content?.html)
  const allowRemote = Boolean(currentDetail && allowRemoteForId === currentDetail.id)
  const htmlHasRemote = useMemo(
    () => hasRemoteMediaUrls(currentDetail?.content?.html),
    [currentDetail?.content?.html]
  )
  const hasRemote = showHtml && htmlHasRemote
  const imageAction = allowRemote ? '拦截图片' : '加载图片'
  const addresses = [
    { label: '发件人', field: 'from', display: senderDisplay, address: senderAddress },
    { label: '收件人', field: 'to', display: recipientDisplay, address: recipientDisplay },
  ] as const

  return (
    <section
      className={`reader-pane${mobileOpen ? ' mobile-open' : ''}`}
      aria-label="邮件阅读器"
    >
      <div className="pane-title-bar">
        <h2 className="pane-title">阅读器</h2>
      </div>
      <div className="reader-mobile-bar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCloseMobile}>
          <ArrowLeft size={15} />
          <span>返回</span>
        </button>
        {currentDetail && (
          <div className="reader-mobile-bar-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setMobileDetailsOpen((open) => !open)}
              aria-expanded={mobileDetailsOpen}
            >
              <span>{mobileDetailsOpen ? '收起详情' : '详情与操作'}</span>
              {mobileDetailsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {canAdmin && (
              <button
                type="button"
                className="btn btn-danger btn-icon"
                style={{ width: 32, height: 32 }}
                onClick={() => onDeleteMail(currentDetail)}
                aria-label="删除邮件"
                title="删除邮件"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="reader-scroll">
        {loading ? (
          <MailReaderSkeleton />
        ) : !currentDetail ? (
          <EmptyState
            icon={<MailOpen size={20} strokeWidth={1.7} />}
            title="未选择邮件"
            description="从左侧列表选择一封邮件开始阅读"
          />
        ) : (
          <>
            <div className={`reader-header${mobileDetailsOpen ? ' mobile-expanded' : ''}`}>
              <h2 className="reader-subject">{currentDetail.subject || '无主题'}</h2>

              <div className="reader-mobile-summary">
                <span className="reader-mobile-sender" title={senderDisplay}>发件人：{senderDisplay}</span>
                <span className="tabular reader-mobile-time">
                  时间：{formatDateFull(currentDetail.received_at).slice(5, 16)}
                </span>
              </div>

              <div className="reader-meta-grid">
                {addresses.map(({ label, field, display, address }) => (
                  <div key={field} className="reader-meta-item">
                    <span className="reader-meta-label">{label}：</span>
                    <span className="reader-address-value" title={display}>{display}</span>
                    {address && (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost reader-icon-action"
                          onClick={() => void copyValue(address, label)}
                          title={`复制${label}`}
                          aria-label={`复制${label}`}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost reader-icon-action"
                          onClick={() => onFilterAddress(field, address)}
                          title={`筛选此${label}`}
                          aria-label={`筛选此${label}`}
                        >
                          <Filter size={13} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
                <time className="reader-time tabular" dateTime={currentDetail.received_at} title="收件时间">
                  <span className="reader-meta-label">时间：</span>{formatDateFull(currentDetail.received_at)}
                </time>
                <div className="reader-message-id">
                  <span className="tabular"><span className="reader-meta-label">ID：</span>{currentDetail.id}</span>
                  {statusBadge && <span className={`chip ${statusBadge.tone}`}>{statusBadge.label}</span>}
                </div>
              </div>
            </div>

              <div className={`reader-action-bar${mobileDetailsOpen ? ' mobile-expanded' : ''}`}>
                <div className="reader-action-left">
                  <div className="segmented reader-view-tabs" role="tablist" aria-label="正文视图切换">
                    {Boolean(currentDetail.content?.html) && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={renderMode === 'html'}
                        className={renderMode === 'html' ? 'active' : ''}
                        onClick={() => setRenderMode('html')}
                      >
                        HTML
                      </button>
                    )}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={renderMode === 'text'}
                      className={renderMode === 'text' ? 'active' : ''}
                      onClick={() => setRenderMode('text')}
                    >
                      纯文本
                    </button>
                    {canAdmin && currentDetail.source_available && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={renderMode === 'source'}
                        className={renderMode === 'source' ? 'active' : ''}
                        onClick={() => setRenderMode('source')}
                      >
                        <Code2 size={13} />
                        <span>原始 MIME</span>
                      </button>
                    )}
                  </div>

                  {hasRemote && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm reader-image-toggle"
                      aria-label={imageAction}
                      aria-pressed={allowRemote}
                      title={allowRemote ? '重新拦截本封邮件的远程图片' : '仅为本封邮件加载远程图片'}
                      onClick={() => setAllowRemoteForId(allowRemote ? null : currentDetail.id)}
                    >
                      {allowRemote ? <ImageOff size={15} /> : <ImageIcon size={15} />}
                      <span>{imageAction}</span>
                    </button>
                  )}
                </div>

                <div className="reader-secondary-actions">
                  {mailTagRecords.map((tag) => (
                    <span key={tag.id} className="chip chip-neutral">
                      {tag.name}
                      {canAdmin && activeMail && (
                        <button
                          type="button"
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 0,
                            display: 'inline-flex',
                          }}
                          disabled={tagBusy}
                          onClick={() => void onRemoveTag(activeMail.id, tag.id)}
                          aria-label={`移除标签 ${tag.name}`}
                        >
                          <X size={11} />
                        </button>
                      )}
                    </span>
                  ))}

                  {canAdmin && (
                    <form
                      onSubmit={handleTagSubmit}
                      style={{ display: 'inline-flex', alignItems: 'center' }}
                    >
                      <input
                        className="input tag-input-inline"
                        list={tagSuggestionsId}
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="+ 添加标签"
                        title="输入标签后按回车确认"
                        aria-label="添加收件地址标签"
                        disabled={tagBusy}
                      />
                      <datalist id={tagSuggestionsId}>
                        {suggestedTags.map((tag) => (
                          <option key={tag.id} value={tag.name} />
                        ))}
                      </datalist>
                    </form>
                  )}

                  {canAdmin && onCreateCleanupRule && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm reader-rule-btn"
                      title="设为清理规则"
                      aria-label="设为清理规则"
                      onClick={() => onCreateCleanupRule(currentDetail)}
                    >
                      <SlidersHorizontal size={13} />
                      <span>清理规则</span>
                    </button>
                  )}

                  {canAdmin && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon reader-desktop-delete"
                      title="删除邮件"
                      aria-label="删除邮件"
                      onClick={() => onDeleteMail(currentDetail)}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>

              {currentDetail.attachments && currentDetail.attachments.length > 0 && (
                <div className="reader-attachments-bar">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-muted)' }}>
                    <Paperclip size={13} />
                    附件 ({currentDetail.attachments.length})
                  </span>
                  {currentDetail.attachments.map((att, idx) => (
                    <span key={`${att.filename || idx}-${idx}`} className="chip chip-neutral">
                      <FileText size={11} />
                      <span>{att.filename || '未命名附件'}</span>
                      <span className="tabular" style={{ color: 'var(--text-muted)' }}>
                        {formatBytes(att.size)}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <div className="reader-body-content">
                {showHtml ? (
                  <MailHtmlFrame
                    mailId={currentDetail.id}
                    html={currentDetail.content?.html || ''}
                    allowRemote={allowRemote}
                  />
                ) : renderMode === 'source' && currentDetail.source_available ? (
                  <pre className="mail-pre source">{currentDetail.content?.source || ''}</pre>
                ) : (
                  <pre className="mail-pre">{currentDetail.content?.text || '（该邮件无纯文本正文）'}</pre>
                )}
              </div>
          </>
        )}
      </div>
    </section>
  )
})
