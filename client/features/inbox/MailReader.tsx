import { memo, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  Code2,
  Copy,
  FileText,
  Filter,
  Image as ImageIcon,
  MailOpen,
  Paperclip,
  Plus,
  Shield,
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
  onAddTag: (mailId: number, name: string) => Promise<boolean>
  onRemoveTag: (mailId: number, tagId: number) => Promise<void>
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

type RenderMode = 'html' | 'text' | 'source'

function parseStatusLabel(status?: string): { label: string; tone: string } {
  if (status === 'parsed') return { label: '完整解析', tone: 'chip-green' }
  if (status === 'parsed_source_truncated') return { label: '已解析，原文未保存', tone: 'chip-green' }
  if (status === 'parse_skipped') return { label: '未完整解析，保留原文', tone: 'chip-warning' }
  if (status === 'too_large') return { label: '原文过大', tone: 'chip-warning' }
  return { label: '邮件详情', tone: 'chip-neutral' }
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
  onAddTag,
  onRemoveTag,
  onNotify,
}: MailReaderProps) {
  const [renderMode, setRenderMode] = useState<RenderMode>('text')
  const [allowRemoteForId, setAllowRemoteForId] = useState<number | null>(null)
  const [tagInput, setTagInput] = useState('')

  useEffect(() => {
    if (!detail) return
    setRenderMode(detail.content?.html ? 'html' : 'text')
  }, [detail?.id, detail?.content?.html])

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
  const statusBadge = parseStatusLabel(detail?.parse_status)
  const senderDisplay = detail?.original_sender || detail?.sender || ''
  const senderAddress = detail?.original_sender || extractEmailAddress(detail?.sender)
  const recipientDisplay = detail?.original_recipient || detail?.recipient || ''
  const showHtml = Boolean(renderMode === 'html' && detail?.content?.html)
  const allowRemote = Boolean(detail && allowRemoteForId === detail.id)
  const htmlHasRemote = useMemo(
    () => hasRemoteMediaUrls(detail?.content?.html),
    [detail?.content?.html]
  )
  const hasRemote = showHtml && htmlHasRemote

  return (
    <section
      className={`reader-pane${mobileOpen ? ' mobile-open' : ''}`}
      aria-label="邮件阅读器"
    >
      <div className="reader-mobile-bar">
        <button type="button" className="btn btn-sm" onClick={onCloseMobile}>
          <ArrowLeft size={14} />
          <span>返回列表</span>
        </button>
      </div>

      <div className="reader-scroll">
        {loading ? (
          <MailReaderSkeleton />
        ) : !detail ? (
          <EmptyState
            icon={<MailOpen size={20} strokeWidth={1.7} />}
            title="未选择邮件"
            description="从左侧列表选择一封邮件开始阅读"
          />
        ) : (
          <div className="reader-sheet">
            <div className="reader-header-card">
              <div className="reader-subject-row">
                <h2 className="reader-subject">{detail.subject || '无主题'}</h2>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span className={`chip ${statusBadge.tone}`}>{statusBadge.label}</span>
                  {canAdmin && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => onDeleteMail(detail)}
                    >
                      <Trash2 size={13} />
                      <span>删除</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="reader-meta-grid">
                <span className="reader-meta-label">发件人</span>
                <div className="reader-address-row">
                  <span className="reader-address-value mono">{senderDisplay}</span>
                  {senderAddress && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => void copyValue(senderAddress, '发件人地址')}
                        title="复制发件人"
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => onFilterAddress('from', senderAddress)}
                        title="筛选此发件人"
                      >
                        <Filter size={12} />
                      </button>
                    </>
                  )}
                </div>

                <span className="reader-meta-label">收件人</span>
                <div className="reader-address-row">
                  <span className="reader-address-value mono">{recipientDisplay}</span>
                  {recipientDisplay && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => void copyValue(recipientDisplay, '收件人地址')}
                        title="复制收件人"
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => onFilterAddress('to', recipientDisplay)}
                        title="筛选此收件人"
                      >
                        <Filter size={12} />
                      </button>
                    </>
                  )}
                </div>

                <span className="reader-meta-label">时间</span>
                <span className="tabular" style={{ color: 'var(--text-secondary)' }}>
                  {formatDateFull(detail.received_at)}
                </span>
              </div>

              {(mailTagRecords.length > 0 || canAdmin) && (
                <div className="reader-tags-row">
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
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <input
                        className="input tag-input-inline"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="添加收件地址标签…"
                        disabled={tagBusy}
                      />
                      <button
                        type="submit"
                        className="btn btn-sm"
                        style={{ height: 26, padding: '0 8px' }}
                        disabled={tagBusy || !tagInput.trim()}
                      >
                        <Plus size={12} />
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {detail.attachments && detail.attachments.length > 0 && (
              <div className="card" style={{ padding: '12px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                  <Paperclip size={13} />
                  <span>附件 ({detail.attachments.length})</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {detail.attachments.map((att, idx) => (
                    <span key={`${att.filename || 'att'}-${idx}`} className="chip chip-neutral">
                      <FileText size={12} />
                      <span>{att.filename || '未命名附件'}</span>
                      <span className="tabular" style={{ opacity: 0.75 }}>
                        {formatBytes(att.size || 0)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="reader-body-card">
              <div className="reader-body-bar">
                <div className="segmented" role="tablist" aria-label="正文视图切换">
                  {Boolean(detail.content?.html) && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={renderMode === 'html'}
                      className={renderMode === 'html' ? 'active' : ''}
                      onClick={() => setRenderMode('html')}
                    >
                      HTML 视图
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
                  {canAdmin && detail.source_available && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={renderMode === 'source'}
                      className={renderMode === 'source' ? 'active' : ''}
                      onClick={() => setRenderMode('source')}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Code2 size={13} />
                        原始 MIME
                      </span>
                    </button>
                  )}
                </div>

                {hasRemote && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-muted)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Shield size={13} />
                      {allowRemote ? '已允许远程图片' : '已拦截远程图片'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setAllowRemoteForId(allowRemote ? null : detail.id)}
                    >
                      <ImageIcon size={13} />
                      <span>{allowRemote ? '重新拦截' : '加载远程图片'}</span>
                    </button>
                  </div>
                )}
              </div>

              {showHtml && detail.content?.html ? (
                <MailHtmlFrame
                  html={detail.content.html}
                  mailId={detail.id}
                  allowRemote={allowRemote}
                />
              ) : renderMode === 'source' && detail.source_available ? (
                <pre className="mail-pre source">
                  {detail.content?.source || '原始 MIME 为空。'}
                </pre>
              ) : (
                <pre className="mail-pre">
                  {detail.content?.text?.trim() || '提取纯文本失败…'}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
})
