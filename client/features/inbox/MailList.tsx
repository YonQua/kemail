import { memo, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  CheckCheck,
  Filter,
  Inbox,
  RefreshCw,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react'
import type { MailQuery, MailSummary, TagRecord } from '../../api/types'
import { EmptyState, MailListSkeleton } from '../../components/ui'
import { MailListItem } from './MailListItem'

interface MailListProps {
  mails: MailSummary[]
  activeMailId: number | null
  selectedIds: number[]
  query: MailQuery
  tags: TagRecord[]
  domains: string[]
  serverTotal: number
  hasMore: boolean
  isRefreshing: boolean
  loadingMore: boolean
  failed: boolean
  hasNewMailHint: boolean
  canAdmin: boolean
  onOpenMail: (mail: MailSummary) => void
  onToggleSelect: (id: number) => void
  onToggleSelectAll: () => void
  onClearSelection: () => void
  onBatchRead: () => void
  onBatchDelete: () => void
  onRefresh: () => void
  onLoadMore: () => void
  onUpdateQuery: (patch: Partial<MailQuery>) => void
  onResetFilters: () => void
  onOpenSearchDialog: () => void
  onOpenTagsDialog: () => void
  onKeyNavigate: (direction: 1 | -1) => void
}

export const MailList = memo(function MailList({
  mails,
  activeMailId,
  selectedIds,
  query,
  tags,
  domains,
  serverTotal,
  hasMore,
  isRefreshing,
  loadingMore,
  failed,
  hasNewMailHint,
  canAdmin,
  onOpenMail,
  onToggleSelect,
  onToggleSelectAll,
  onClearSelection,
  onBatchRead,
  onBatchDelete,
  onRefresh,
  onLoadMore,
  onUpdateQuery,
  onResetFilters,
  onOpenSearchDialog,
  onOpenTagsDialog,
  onKeyNavigate,
}: MailListProps) {
  const [keywordDraft, setKeywordDraft] = useState(query.query)
  const [keyboardNavMode, setKeyboardNavMode] = useState(false)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const loadMoreSentinelRef = useRef<HTMLButtonElement | null>(null)
  const keyboardNavRef = useRef(false)
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)
  const loadMoreStateRef = useRef({ hasMore, loadingMore, isRefreshing, onLoadMore })
  loadMoreStateRef.current = { hasMore, loadingMore, isRefreshing, onLoadMore }

  useEffect(() => {
    setKeywordDraft(query.query)
  }, [query.query])

  useEffect(() => {
    if (!keyboardNavRef.current) return
    keyboardNavRef.current = false
    if (!activeMailId || !scrollContainerRef.current) return
    const activeEl = scrollContainerRef.current.querySelector<HTMLElement>('.mail-card.active')
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeMailId])

  useEffect(() => {
    const root = scrollContainerRef.current
    const sentinel = loadMoreSentinelRef.current
    if (!root || !sentinel || !hasMore || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        const state = loadMoreStateRef.current
        if (state.hasMore && !state.loadingMore && !state.isRefreshing) {
          state.onLoadMore()
        }
      },
      { root, rootMargin: '0px 0px 120px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const allSelected = mails.length > 0 && mails.every((m) => selectedSet.has(m.id))
  const someSelected = selectedIds.length > 0 && !allSelected
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t.name])), [tags])

  const hasFilters = Boolean(
    query.query ||
      query.from ||
      query.to ||
      query.subject ||
      query.unread ||
      query.tagId ||
      query.recipientDomain
  )

  const handleKeywordSubmit = (event: FormEvent) => {
    event.preventDefault()
    onUpdateQuery({ query: keywordDraft.trim() })
  }

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement
    if (target.closest('input, select, textarea, button, a')) return
    event.preventDefault()
    keyboardNavRef.current = true
    setKeyboardNavMode(true)
    onKeyNavigate(event.key === 'ArrowDown' ? 1 : -1)
  }

  const viewOrderValue = query.unread ? `unread-${query.sort}` : query.sort

  return (
    <section className="mail-list-pane" aria-label="邮件列表" onKeyDown={handleListKeyDown}>
      <div className="pane-title-bar">
        <h2 className="pane-title">收件箱</h2>
      </div>
      <div className="pane-header">
        <form className="search-row" onSubmit={handleKeywordSubmit}>
          <div className="search-box">
            <Search size={14} />
            <input
              className="input"
              value={keywordDraft}
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索主题、发件人、收件人…"
              aria-label="搜索邮件"
            />
            {(keywordDraft || query.query) && (
              <button
                type="button"
                className="btn btn-ghost btn-icon search-clear"
                style={{ width: 24, height: 24 }}
                onClick={() => {
                  setKeywordDraft('')
                  if (query.query) onUpdateQuery({ query: '' })
                }}
                aria-label="清空搜索"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onOpenSearchDialog}
            title="高级筛选"
            aria-label="高级筛选"
          >
            <Filter size={15} />
          </button>
          <button
            type="button"
            className={`btn btn-icon${hasNewMailHint ? ' has-new-mail' : ''}`}
            onClick={onRefresh}
            disabled={isRefreshing}
            title={hasNewMailHint ? '有新邮件，点击刷新列表' : '刷新列表'}
            aria-label={hasNewMailHint ? '有新邮件，点击刷新列表' : '刷新列表'}
          >
            <RefreshCw size={15} className={isRefreshing ? 'ui-spin' : undefined} />
          </button>
        </form>

        <div className="filter-row">
          <select
            className="select"
            value={viewOrderValue}
            onChange={(e) => {
              const val = e.target.value
              onUpdateQuery({
                unread: val.startsWith('unread-'),
                sort: val.endsWith('asc') ? 'asc' : 'desc',
              })
            }}
            aria-label="排序与未读筛选"
          >
            <option value="desc">最新优先</option>
            <option value="asc">最早优先</option>
            <option value="unread-desc">仅未读 · 最新</option>
            <option value="unread-asc">仅未读 · 最早</option>
          </select>

          <select
            className="select"
            value={query.recipientDomain}
            onChange={(e) => onUpdateQuery({ recipientDomain: e.target.value })}
            aria-label="按收件域名筛选"
          >
            <option value="">全部域名</option>
            {domains.map((domain) => (
              <option key={domain} value={domain}>
                @{domain}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={query.tagId}
            onChange={(e) => onUpdateQuery({ tagId: e.target.value })}
            aria-label="按标签筛选"
          >
            <option value="">全部标签</option>
            {tags.map((tag) => (
              <option key={tag.id} value={String(tag.id)}>
                {tag.name} ({tag.recipient_count})
              </option>
            ))}
          </select>
        </div>

        {(query.from || query.to || query.subject) && (
          <div className="active-filters-bar">
            {query.from && (
              <span className="filter-tag">
                发件人: {query.from}
                <button type="button" onClick={() => onUpdateQuery({ from: '' })} aria-label="清除发件人筛选">
                  <X size={11} />
                </button>
              </span>
            )}
            {query.to && (
              <span className="filter-tag">
                收件人: {query.to}
                <button type="button" onClick={() => onUpdateQuery({ to: '' })} aria-label="清除收件人筛选">
                  <X size={11} />
                </button>
              </span>
            )}
            {query.subject && (
              <span className="filter-tag">
                主题: {query.subject}
                <button type="button" onClick={() => onUpdateQuery({ subject: '' })} aria-label="清除主题筛选">
                  <X size={11} />
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      {selectedIds.length > 0 && canAdmin ? (
        <div className="batch-bar">
          <label className="select-all-label">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected
              }}
              onChange={onToggleSelectAll}
              aria-label={allSelected ? '取消全选' : '全选当前列表'}
            />
            <span className="tabular">已选 {selectedIds.length} 封</span>
          </label>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={onBatchRead}>
              <CheckCheck size={13} />
              <span>标为已读</span>
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={onBatchDelete}>
              <Trash2 size={13} />
              <span>删除</span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClearSelection}>
              取消
            </button>
          </div>
        </div>
      ) : (
        <div className="list-meta-bar">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {canAdmin && mails.length > 0 && (
              <label className="select-all-label" title="全选当前已加载邮件">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={onToggleSelectAll}
                  aria-label="全选当前列表"
                />
              </label>
            )}
            <span className="tabular">
              已加载 {mails.length} 封 · 共 {serverTotal} 封
            </span>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {hasFilters && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ height: 24, padding: '0 6px', fontSize: 12 }}
                onClick={() => {
                  setKeywordDraft('')
                  onResetFilters()
                }}
              >
                重置筛选
              </button>
            )}
            {canAdmin && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ height: 24, padding: '0 6px', fontSize: 12 }}
                onClick={onOpenTagsDialog}
              >
                <Tags size={12} />
                <span>管理标签</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className={`mail-list-scroll${keyboardNavMode ? ' keyboard-nav' : ''}`}
        tabIndex={0}
        onPointerDown={(event) => {
          lastPointerRef.current = { x: event.clientX, y: event.clientY }
          if (keyboardNavMode) setKeyboardNavMode(false)
        }}
        onPointerMove={(event) => {
          const prev = lastPointerRef.current
          if (!prev) {
            lastPointerRef.current = { x: event.clientX, y: event.clientY }
            return
          }
          if (Math.abs(event.clientX - prev.x) > 3 || Math.abs(event.clientY - prev.y) > 3) {
            lastPointerRef.current = { x: event.clientX, y: event.clientY }
            if (keyboardNavMode) setKeyboardNavMode(false)
          }
        }}
      >
        {mails.length === 0 ? (
          isRefreshing ? (
            <MailListSkeleton count={7} />
          ) : (
            <EmptyState
              icon={<Inbox size={20} strokeWidth={1.7} />}
              tone={failed ? 'error' : 'default'}
              title={
                failed
                  ? '加载失败'
                  : hasFilters
                    ? '没有匹配的邮件'
                    : '收件箱为空'
              }
              description={
                failed
                  ? '请检查网络状态后重试'
                  : hasFilters
                    ? '尝试调整关键词或清除当前筛选条件'
                    : '新邮件到达后会自动出现在这里'
              }
              action={
                failed ? (
                  <button type="button" className="btn btn-sm" onClick={onRefresh}>
                    <RefreshCw size={13} />
                    <span>重新加载</span>
                  </button>
                ) : hasFilters ? (
                  <button type="button" className="btn btn-sm" onClick={onResetFilters}>
                    <span>清除筛选</span>
                  </button>
                ) : undefined
              }
            />
          )
        ) : (
          <>
            {mails.map((mail) => (
              <MailListItem
                key={mail.id}
                mail={mail}
                active={mail.id === activeMailId}
                selected={selectedSet.has(mail.id)}
                canAdmin={canAdmin}
                tagMap={tagMap}
                onOpen={onOpenMail}
                onToggleSelect={onToggleSelect}
              />
            ))}

            {hasMore ? (
              <button
                ref={loadMoreSentinelRef}
                type="button"
                className="load-more-indicator"
                disabled={loadingMore || isRefreshing}
                onClick={onLoadMore}
              >
                {loadingMore ? '正在加载更多…' : '加载更多邮件'}
              </button>
            ) : (
              <div className="load-more-indicator done">已加载全部邮件</div>
            )}
          </>
        )}
      </div>
    </section>
  )
})
