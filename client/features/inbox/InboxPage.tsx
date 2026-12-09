import { useCallback, useEffect, useRef, useState } from 'react'
import { batchDeleteMessages, deleteMessage, listMessages } from '../../api/messages'
import type { MailDetail, MailListResponse, MailQuery, MailSummary } from '../../api/types'
import { ConfirmDialog, useConfirmDialog } from '../../components/ui'
import { useBatchedRead } from '../../hooks/useBatchedRead'
import { useInboxCatalogs } from '../../hooks/useInboxCatalogs'
import type { PushStatus } from '../../hooks/useInboxPush'
import { useInboxSync } from '../../hooks/useInboxSync'
import { useMailDetail } from '../../hooks/useMailDetail'
import { MailList } from './MailList'
import { MailReader } from './MailReader'
import { buildListPath, DEFAULT_QUERY, mergeById, PAGE_SIZE } from './query'
import { SearchDialog } from './SearchDialog'
import { TagsDialog } from './TagsDialog'

const REFRESH_TIMEOUT_MS = 10000

interface InboxPageProps {
  token: string
  canAdmin: boolean
  active: boolean
  refreshNonce: number
  initialPage: MailListResponse | null
  presetFilters: Partial<MailQuery> | null
  onPresetConsumed: () => void
  onPushStatusChange: (status: PushStatus) => void
  onStatsDirty: () => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function InboxPage({
  token,
  canAdmin,
  active,
  refreshNonce,
  initialPage,
  presetFilters,
  onPresetConsumed,
  onPushStatusChange,
  onStatsDirty,
  onNotify,
}: InboxPageProps) {
  const [query, setQuery] = useState<MailQuery>(DEFAULT_QUERY)
  const { confirm, dialogProps } = useConfirmDialog()
  const [mails, setMails] = useState<MailSummary[]>(() => initialPage?.messages || [])
  const [serverTotal, setServerTotal] = useState<number>(() => Number(initialPage?.page_info?.total_count || 0))
  const [nextCursor, setNextCursor] = useState<string>(() => String(initialPage?.page_info?.next_cursor || ''))
  const [hasMore, setHasMore] = useState<boolean>(() => initialPage?.page_info?.has_more === true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)
  const [tagsDialogOpen, setTagsDialogOpen] = useState(false)

  const latestIdRef = useRef<number | null>(
    Number.isSafeInteger(initialPage?.latest_id) ? (initialPage?.latest_id as number) : null
  )
  const requestTokenRef = useRef(0)
  const activeFetchIdRef = useRef(0)
  const activeLoadMoreIdRef = useRef(0)
  const bgAbortRef = useRef<AbortController | null>(null)
  const pendingBgRefreshRef = useRef(false)
  const bgRefreshRef = useRef<() => Promise<void>>(async () => {})
  const wasActiveRef = useRef(active)
  const initializedForTokenRef = useRef('')

  const queryRef = useRef(query)
  queryRef.current = query
  const mailsRef = useRef(mails)
  mailsRef.current = mails
  const busyRef = useRef({ isRefreshing: false, loadingMore: false })

  const detailRef = useRef<ReturnType<typeof useMailDetail> | null>(null)

  const batchedRead = useBatchedRead({
    token,
    canWrite: canAdmin,
    onCommitted: (ids) => {
      const idSet = new Set(ids)
      setMails((prev) => {
        const updated = prev.map((m) => (idSet.has(m.id) ? { ...m, is_read: 1 } : m))
        return queryRef.current.unread ? updated.filter((m) => !m.is_read) : updated
      })
      detailRef.current?.patchActiveRead(idSet)
      onStatsDirty()
    },
    onError: (msg) => onNotify(msg, 'error'),
  })

  const mailDetail = useMailDetail({
    token,
    initialMail: initialPage?.messages?.[0] || null,
    isReadConfirmed: batchedRead.isConfirmed,
    onError: (msg) => onNotify(msg, 'error'),
  })
  detailRef.current = mailDetail

  const openMail = useCallback(
    (mail: MailSummary) => {
      setMobileDrawerOpen(true)
      batchedRead.queue(mail.id, Boolean(mail.is_read))
      void mailDetail.loadDetail(mail)
    },
    [batchedRead, mailDetail]
  )

  const fetchMails = useCallback(
    async (targetQuery: MailQuery) => {
      bgAbortRef.current?.abort()
      latestIdRef.current = null
      mailDetail.resetCache()
      batchedRead.clearConfirmed()
      setFailed(false)
      setIsRefreshing(true)
      setLoadingMore(false)
      setSelectedIds([])

      const reqToken = ++requestTokenRef.current
      const fetchId = ++activeFetchIdRef.current
      activeLoadMoreIdRef.current += 1
      busyRef.current.isRefreshing = true
      busyRef.current.loadingMore = false
      try {
        const data = await listMessages(token, buildListPath(targetQuery))
        if (reqToken !== requestTokenRef.current) return
        const list = (data.messages || []).map((m) =>
          batchedRead.isConfirmed(m.id) ? { ...m, is_read: 1 } : m
        )
        setMails(targetQuery.unread ? list.filter((m) => !m.is_read) : list)
        if (Number.isFinite(data.page_info?.total_count)) {
          setServerTotal(Number(data.page_info?.total_count))
        }
        setNextCursor(String(data.page_info?.next_cursor || ''))
        setHasMore(data.page_info?.has_more === true)
        if (Number.isSafeInteger(data.latest_id)) {
          latestIdRef.current = data.latest_id as number
        }

        const currentActive = mailDetail.activeMailRef.current
        const matched = currentActive && list.find((m) => m.id === currentActive.id)
        const nextToShow = matched || list[0] || null
        if (!nextToShow) {
          mailDetail.clearDetail()
          setMobileDrawerOpen(false)
        } else {
          void mailDetail.loadDetail(nextToShow)
        }
      } catch (err) {
        if (reqToken !== requestTokenRef.current) return
        setFailed(true)
        onNotify(`邮件列表加载失败: ${(err as Error).message}`, 'error')
      } finally {
        if (fetchId === activeFetchIdRef.current) {
          busyRef.current.isRefreshing = false
          setIsRefreshing(false)
          if (pendingBgRefreshRef.current && !busyRef.current.loadingMore) {
            pendingBgRefreshRef.current = false
            queueMicrotask(() => void bgRefreshRef.current())
          }
        }
      }
    },
    [batchedRead, mailDetail, onNotify, token]
  )

  const refreshInBackground = useCallback(async () => {
    if (!active || document.visibilityState !== 'visible') return
    if (busyRef.current.isRefreshing || busyRef.current.loadingMore) {
      pendingBgRefreshRef.current = true
      return
    }
    pendingBgRefreshRef.current = false

    const reqToken = requestTokenRef.current
    bgAbortRef.current?.abort()
    const controller = new AbortController()
    bgAbortRef.current = controller
    const timeout = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)

    try {
      const targetQuery = queryRef.current
      const loadedCount = Math.max(PAGE_SIZE, mailsRef.current.length)
      let collected: MailSummary[] = []
      let cursor = ''
      let latestId: number | undefined
      let totalCount: number | undefined
      let lastData: MailListResponse | null = null

      do {
        const limit = Math.min(PAGE_SIZE, loadedCount - collected.length)
        const afterId = cursor ? null : latestIdRef.current
        const data = await listMessages(
          token,
          buildListPath(targetQuery, { cursor, limit, afterId, includeTotal: !cursor }),
          { signal: controller.signal }
        )
        if (controller.signal.aborted || reqToken !== requestTokenRef.current) return
        if (data.unchanged === true) {
          if (Number.isSafeInteger(data.latest_id)) latestIdRef.current = data.latest_id as number
          return
        }
        if (!Array.isArray(data.messages)) return
        if (!cursor) {
          latestId = data.latest_id
          totalCount = data.page_info?.total_count
        }
        collected = mergeById(collected, data.messages)
        lastData = data
        const next = data.page_info?.has_more ? String(data.page_info.next_cursor || '') : ''
        if (next && next === cursor) return
        cursor = next
      } while (cursor && collected.length < loadedCount)

      const normalized = collected.map((m) =>
        batchedRead.isConfirmed(m.id) ? { ...m, is_read: 1 } : m
      )
      const finalList = targetQuery.unread ? normalized.filter((m) => !m.is_read) : normalized
      setMails(finalList)
      if (Number.isFinite(totalCount)) setServerTotal(Number(totalCount))
      if (lastData?.page_info) {
        setNextCursor(String(lastData.page_info.next_cursor || ''))
        setHasMore(lastData.page_info.has_more === true)
      }
      if (Number.isSafeInteger(latestId)) latestIdRef.current = latestId as number

      setSelectedIds((prev) => {
        const visible = new Set(finalList.map((m) => m.id))
        return prev.filter((id) => visible.has(id))
      })

      const activeId = mailDetail.activeMailRef.current?.id
      if (activeId) {
        const updatedActive = finalList.find((m) => m.id === activeId)
        if (updatedActive) mailDetail.setActiveMail(updatedActive)
      } else if (finalList.length > 0) {
        void mailDetail.loadDetail(finalList[0])
      }
    } catch {
      // Background errors retry silently on next tick.
    } finally {
      clearTimeout(timeout)
      if (bgAbortRef.current === controller) bgAbortRef.current = null
    }
  }, [active, batchedRead, mailDetail, token])

  bgRefreshRef.current = refreshInBackground

  const handleFullRefresh = useCallback(() => fetchMails(queryRef.current), [fetchMails])

  useInboxSync({
    active,
    token,
    refreshNonce,
    onBackgroundRefresh: refreshInBackground,
    onFullRefresh: handleFullRefresh,
    onStatusChange: onPushStatusChange,
  })

  const updateQuery = useCallback(
    (patch: Partial<MailQuery>) => {
      const next: MailQuery = { ...queryRef.current, ...patch }
      setQuery(next)
      void fetchMails(next)
    },
    [fetchMails]
  )

  const handleRecipientTagsUpdated = useCallback(
    (recipientKey: string, tagIds: number[]) => {
      requestTokenRef.current += 1
      bgAbortRef.current?.abort()
      setMails((prev) =>
        prev.map((m) => (m.recipient_key === recipientKey ? { ...m, tag_ids: tagIds } : m))
      )
      mailDetail.patchActiveTags(recipientKey, tagIds)
    },
    [mailDetail]
  )

  const handleTagDeleted = useCallback(
    (deletedTagId: number) => {
      if (queryRef.current.tagId === String(deletedTagId)) {
        updateQuery({ tagId: '' })
      }
    },
    [updateQuery]
  )

  const catalogs = useInboxCatalogs({
    token,
    canAdmin,
    onRecipientTagsUpdated: handleRecipientTagsUpdated,
    onTagDeleted: handleTagDeleted,
    onError: (msg) => onNotify(msg, 'error'),
  })

  useEffect(() => {
    if (initializedForTokenRef.current === token) return
    initializedForTokenRef.current = token
    catalogs.reloadAll()
    if (initialPage?.messages?.[0]) {
      void mailDetail.loadDetail(initialPage.messages[0])
    }
  }, [catalogs, initialPage, mailDetail, token])

  useEffect(() => {
    const wasActive = wasActiveRef.current
    wasActiveRef.current = active
    if (!active || wasActive || presetFilters) return
    const q = queryRef.current
    const hasActiveFilters = Boolean(
      q.query || q.from || q.to || q.subject || q.unread || q.tagId || q.recipientDomain
    )
    if (!hasActiveFilters) return
    const nextQuery: MailQuery = { ...DEFAULT_QUERY, sort: q.sort }
    queryRef.current = nextQuery
    setQuery(nextQuery)
    void fetchMails(nextQuery)
  }, [active, fetchMails, presetFilters])

  useEffect(() => {
    if (!presetFilters) return
    const nextQuery: MailQuery = { ...DEFAULT_QUERY, sort: queryRef.current.sort, ...presetFilters }
    queryRef.current = nextQuery
    setQuery(nextQuery)
    onPresetConsumed()
    void fetchMails(nextQuery)
  }, [fetchMails, onPresetConsumed, presetFilters])

  const handleLoadMore = useCallback(async () => {
    if (busyRef.current.isRefreshing || busyRef.current.loadingMore || !hasMore || !nextCursor) return
    busyRef.current.loadingMore = true
    setLoadingMore(true)
    const reqToken = ++requestTokenRef.current
    const loadMoreId = ++activeLoadMoreIdRef.current
    bgAbortRef.current?.abort()
    try {
      const data = await listMessages(
        token,
        buildListPath(queryRef.current, { cursor: nextCursor, includeTotal: false })
      )
      if (reqToken !== requestTokenRef.current) return
      const incoming = (data.messages || []).map((m) =>
        batchedRead.isConfirmed(m.id) ? { ...m, is_read: 1 } : m
      )
      setMails((prev) => mergeById(prev, incoming))
      setNextCursor(String(data.page_info?.next_cursor || ''))
      setHasMore(data.page_info?.has_more === true)
    } catch (err) {
      if (reqToken !== requestTokenRef.current) return
      onNotify(`加载更多失败: ${(err as Error).message}`, 'error')
    } finally {
      if (loadMoreId === activeLoadMoreIdRef.current) {
        busyRef.current.loadingMore = false
        setLoadingMore(false)
        if (pendingBgRefreshRef.current && !busyRef.current.isRefreshing) {
          pendingBgRefreshRef.current = false
          queueMicrotask(() => void bgRefreshRef.current())
        }
      }
    }
  }, [batchedRead, hasMore, nextCursor, onNotify, token])

  const handleDeleteMail = useCallback(
    (mail: MailDetail) => {
      if (!canAdmin) return
      confirm({
        title: '删除邮件',
        description: `确定删除邮件「${mail.subject || '无主题'}」吗？此操作不可撤销。`,
        confirmLabel: '确认删除',
        tone: 'danger',
        onConfirm: async () => {
          try {
            await deleteMessage(token, mail.id)
            requestTokenRef.current += 1
            bgAbortRef.current?.abort()
            mailDetail.evictCache(mail.id)
            const currentList = mailsRef.current
            const idx = currentList.findIndex((m) => m.id === mail.id)
            const remaining = currentList.filter((m) => m.id !== mail.id)
            setMails(remaining)
            setSelectedIds((prev) => prev.filter((id) => id !== mail.id))
            setServerTotal((prev) => Math.max(0, prev - 1))
            if (mailDetail.activeMailRef.current?.id === mail.id) {
              const nextMail = remaining[Math.max(0, Math.min(idx, remaining.length - 1))] || null
              if (nextMail) {
                void mailDetail.loadDetail(nextMail)
              } else {
                mailDetail.clearDetail()
                setMobileDrawerOpen(false)
              }
            }
            onStatsDirty()
            onNotify('邮件已删除', 'success')
          } catch {
            onNotify('删除失败', 'error')
          }
        },
      })
    },
    [canAdmin, confirm, mailDetail, onNotify, onStatsDirty, token]
  )

  const handleBatchDelete = useCallback(() => {
    if (!canAdmin || selectedIds.length === 0) return
    if (selectedIds.length > 100) {
      onNotify('每次最多批量删除 100 封邮件，请分批操作', 'error')
      return
    }
    const idsToDelete = [...selectedIds]
    confirm({
      title: '批量删除邮件',
      description: `确定批量删除选中的 ${idsToDelete.length} 封邮件吗？此操作不可撤销。`,
      confirmLabel: '确认删除',
      tone: 'danger',
      onConfirm: async () => {
        try {
          const result = await batchDeleteMessages(token, idsToDelete)
          onStatsDirty()
          onNotify(`已删除 ${result.deleted_count || 0} 封邮件`, 'success')
          void fetchMails(queryRef.current)
        } catch {
          onNotify('批量删除失败，请重试', 'error')
        }
      },
    })
  }, [canAdmin, confirm, fetchMails, onNotify, onStatsDirty, selectedIds, token])

  const handleBatchRead = useCallback(() => {
    if (!canAdmin || selectedIds.length === 0) return
    selectedIds.forEach((id) => {
      const m = mailsRef.current.find((item) => item.id === id)
      batchedRead.queue(id, Boolean(m?.is_read))
    })
    setSelectedIds([])
  }, [batchedRead, canAdmin, selectedIds])

  const handleKeyNavigate = useCallback(
    (direction: 1 | -1) => {
      const list = mailsRef.current
      if (list.length === 0) return
      const activeId = mailDetail.activeMailRef.current?.id
      const currentIdx = activeId ? list.findIndex((m) => m.id === activeId) : -1
      const nextIdx =
        currentIdx === -1
          ? direction > 0
            ? 0
            : list.length - 1
          : Math.max(0, Math.min(list.length - 1, currentIdx + direction))
      const target = list[nextIdx]
      if (target && target.id !== activeId) openMail(target)
    },
    [mailDetail, openMail]
  )

  const handleToggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }, [])

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const allIds = mailsRef.current.map((m) => m.id)
      const prevSet = new Set(prev)
      const allSelected = allIds.length > 0 && allIds.every((id) => prevSet.has(id))
      return allSelected ? [] : allIds
    })
  }, [])

  const handleClearSelection = useCallback(() => setSelectedIds([]), [])

  const handleManualRefresh = useCallback(() => {
    catalogs.reloadAll()
    void fetchMails(queryRef.current)
  }, [catalogs, fetchMails])

  const handleResetFilters = useCallback(() => {
    const next = { ...DEFAULT_QUERY, sort: queryRef.current.sort }
    setQuery(next)
    void fetchMails(next)
  }, [fetchMails])

  const handleOpenSearchDialog = useCallback(() => setSearchDialogOpen(true), [])
  const handleOpenTagsDialog = useCallback(() => {
    catalogs.clearTagError()
    setTagsDialogOpen(true)
  }, [catalogs])
  const handleCloseMobile = useCallback(() => setMobileDrawerOpen(false), [])
  const handleFilterAddress = useCallback(
    (field: 'from' | 'to', address: string) => updateQuery({ [field]: address }),
    [updateQuery]
  )
  const handleAddTag = useCallback(
    (mailId: number, name: string) => catalogs.addRecipientTag(mailId, name),
    [catalogs]
  )
  const handleRemoveTag = useCallback(
    async (mailId: number, tagId: number) => {
      await catalogs.removeRecipientTag(mailId, tagId)
    },
    [catalogs]
  )

  return (
    <div className="inbox-workspace">
      <MailList
        mails={mails}
        activeMailId={mailDetail.activeMail?.id ?? null}
        selectedIds={selectedIds}
        query={query}
        tags={catalogs.tags}
        domains={catalogs.domains}
        serverTotal={serverTotal}
        hasMore={hasMore}
        isRefreshing={isRefreshing}
        loadingMore={loadingMore}
        failed={failed}
        canAdmin={canAdmin}
        onOpenMail={openMail}
        onToggleSelect={handleToggleSelect}
        onToggleSelectAll={handleToggleSelectAll}
        onClearSelection={handleClearSelection}
        onBatchRead={handleBatchRead}
        onBatchDelete={handleBatchDelete}
        onRefresh={handleManualRefresh}
        onLoadMore={handleLoadMore}
        onUpdateQuery={updateQuery}
        onResetFilters={handleResetFilters}
        onOpenSearchDialog={handleOpenSearchDialog}
        onOpenTagsDialog={handleOpenTagsDialog}
        onKeyNavigate={handleKeyNavigate}
      />

      <MailReader
        activeMail={mailDetail.activeMail}
        detail={mailDetail.detail}
        loading={mailDetail.loading}
        mobileOpen={mobileDrawerOpen}
        canAdmin={canAdmin}
        tags={catalogs.tags}
        tagBusy={catalogs.tagBusy}
        onCloseMobile={handleCloseMobile}
        onFilterAddress={handleFilterAddress}
        onDeleteMail={handleDeleteMail}
        onAddTag={handleAddTag}
        onRemoveTag={handleRemoveTag}
        onNotify={onNotify}
      />

      {searchDialogOpen && (
        <SearchDialog
          initialFrom={query.from}
          initialTo={query.to}
          initialSubject={query.subject}
          onApply={(filters) => {
            setSearchDialogOpen(false)
            updateQuery(filters)
          }}
          onClose={() => setSearchDialogOpen(false)}
        />
      )}

      {tagsDialogOpen && (
        <TagsDialog
          tags={catalogs.tags}
          busy={catalogs.tagBusy}
          error={catalogs.tagError}
          onRename={(tagId, name) => catalogs.renameTagById(tagId, name)}
          onDelete={async (tag) => {
            confirm({
              title: '删除标签',
              description: `删除标签「${tag.name}」及其所有地址关联？此操作不可撤销。`,
              confirmLabel: '确认删除',
              tone: 'danger',
              onConfirm: async () => {
                await catalogs.deleteTagById(tag.id)
              },
            })
          }}
          onClose={() => setTagsDialogOpen(false)}
        />
      )}

      <ConfirmDialog {...dialogProps} />
    </div>
  )
}
