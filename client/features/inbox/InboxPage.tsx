import { MailWorkspace } from '../../components/MailWorkspace'
import type { SendingDomains } from '../../hooks/useSendingDomains'
import { useCallback, useEffect, useRef, useState } from 'react'
import { extractEmailAddress } from '../../api/client'
import { batchDeleteMessages, deleteMessage, listMessages } from '../../api/messages'
import type { MailDetail, MailListResponse, MailPermissions, MailQuery, MailSummary } from '../../api/types'
import { ConfirmDialog, useConfirmDialog } from '../../components/ui'
import { CleanupRuleDialog, EMPTY_RULE_DRAFT, type RuleDraft } from '../governance/CleanupRuleDialog'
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
  sending: SendingDomains
  onCompose: (mail: MailDetail, forward?: boolean) => void
  permissions: MailPermissions
  preferences: import('../../Preferences').ReadingPreferences
  selected: boolean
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
  sending,
  onCompose,
  permissions: { admin: canAdmin, consume: canConsume },
  preferences, selected, active,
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
  const [hasNewMailHint, setHasNewMailHint] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [searchDialogOpen, setSearchDialogOpen] = useState(false)
  const [tagsDialogOpen, setTagsDialogOpen] = useState(false)
  const [cleanupRuleDraft, setCleanupRuleDraft] = useState<RuleDraft | null>(null)

  const latestIdRef = useRef<number | null>(
    Number.isSafeInteger(initialPage?.latest_id) ? (initialPage?.latest_id as number) : null
  )
  const requestTokenRef = useRef(0)
  const activeFetchIdRef = useRef(0)
  const activeLoadMoreIdRef = useRef(0)
  const bgAbortRef = useRef<AbortController | null>(null)
  const pendingBgRefreshRef = useRef(false)
  const bgRefreshRef = useRef<() => Promise<void>>(async () => {})
  const wasActiveRef = useRef(selected)
  const initializedForTokenRef = useRef('')

  const queryRef = useRef(query)
  queryRef.current = query
  const mailsRef = useRef(mails)
  mailsRef.current = mails
  const busyRef = useRef({ isRefreshing: false, loadingMore: false })

  const detailRef = useRef<ReturnType<typeof useMailDetail> | null>(null)

  const batchedRead = useBatchedRead({
    token,
    canWrite: canConsume,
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
    onActivated: (mail) => batchedRead.queue(mail.id, Boolean(mail.is_read)),
    onError: (msg) => onNotify(msg, 'error'),
  })
  detailRef.current = mailDetail

  const {
    activeMail,
    activeMailRef,
    detail,
    loading: detailLoading,
    loadDetail,
    clearDetail,
    hasLoadedDetail,
    syncActiveSummary,
    evictCache,
    patchActiveTags,
  } = mailDetail

  const openMail = useCallback(
    (mail: MailSummary) => {
      setMobileDrawerOpen(true)
      void loadDetail(mail, { markRead: true })
    },
    [loadDetail]
  )

  const fetchMails = useCallback(
    async (targetQuery: MailQuery, options: { resetOnSwitch?: boolean } = {}) => {
      bgAbortRef.current?.abort()
      latestIdRef.current = null
      batchedRead.clearConfirmed()
      setFailed(false)
      setHasNewMailHint(false)
      setIsRefreshing(true)
      setLoadingMore(false)
      setSelectedIds([])
      if (options.resetOnSwitch) {
        setMails([])
        setServerTotal(0)
        setNextCursor('')
        setHasMore(false)
        clearDetail()
        setMobileDrawerOpen(false)
      }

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
        const visible = targetQuery.unread ? list.filter((m) => !m.is_read) : list
        setMails(visible)
        if (Number.isFinite(data.page_info?.total_count)) {
          setServerTotal(Number(data.page_info?.total_count))
        }
        setNextCursor(String(data.page_info?.next_cursor || ''))
        setHasMore(data.page_info?.has_more === true)
        if (Number.isSafeInteger(data.latest_id)) {
          latestIdRef.current = data.latest_id as number
        }

        const currentActive = activeMailRef.current
        const matched = currentActive ? visible.find((m) => m.id === currentActive.id) : null
        if (matched) {
          if (hasLoadedDetail(matched.id)) {
            syncActiveSummary(matched)
          } else {
            void loadDetail(matched)
          }
        } else if (visible[0]) {
          void loadDetail(visible[0])
        } else {
          clearDetail()
          setMobileDrawerOpen(false)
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
    [
      activeMailRef,
      batchedRead,
      clearDetail,
      hasLoadedDetail,
      loadDetail,
      onNotify,
      syncActiveSummary,
      token,
    ]
  )

  const refreshInBackground = useCallback(async (arrivalsOnly = false) => {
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
      const isDeepPaged = mailsRef.current.length > PAGE_SIZE

      // Only new-mail events can safely skip a page whose latest ID has not advanced.
      const data = await listMessages(
        token,
        buildListPath(targetQuery, {
          limit: isDeepPaged ? 1 : PAGE_SIZE,
          afterId: arrivalsOnly ? latestIdRef.current : null,
          includeTotal: !isDeepPaged || !arrivalsOnly,
        }),
        { signal: controller.signal }
      )
      if (controller.signal.aborted || reqToken !== requestTokenRef.current) return
      if (data.unchanged === true) {
        if (Number.isSafeInteger(data.latest_id)) latestIdRef.current = data.latest_id as number
        return
      }
      if (!Array.isArray(data.messages)) return

      if (isDeepPaged) {
        const total = data.page_info?.total_count
        if (total !== undefined && total < serverTotal) {
          await fetchMails(targetQuery)
        } else if (data.messages.length && (arrivalsOnly || Number(total) > serverTotal)) {
          if (Number.isSafeInteger(data.latest_id)) latestIdRef.current = data.latest_id as number
          setHasNewMailHint(true)
        }
        return
      }

      const normalized = data.messages.map((m) =>
        batchedRead.isConfirmed(m.id) ? { ...m, is_read: 1 } : m
      )
      const finalList = targetQuery.unread ? normalized.filter((m) => !m.is_read) : normalized
      setMails(finalList)
      setHasNewMailHint(false)
      if (Number.isFinite(data.page_info?.total_count)) {
        setServerTotal(Number(data.page_info?.total_count))
      }
      if (data.page_info) {
        setNextCursor(String(data.page_info.next_cursor || ''))
        setHasMore(data.page_info.has_more === true)
      }
      if (Number.isSafeInteger(data.latest_id)) latestIdRef.current = data.latest_id as number

      setSelectedIds((prev) => {
        const visible = new Set(finalList.map((m) => m.id))
        return prev.filter((id) => visible.has(id))
      })

      const activeId = activeMailRef.current?.id
      const updatedActive = finalList.find((m) => m.id === activeId)
      if (updatedActive) {
        syncActiveSummary(updatedActive)
      } else if (!activeId || !arrivalsOnly) {
        if (finalList.length) void loadDetail(finalList[0])
        else {
          clearDetail()
          setMobileDrawerOpen(false)
        }
      }
    } catch {
      // Background errors retry silently on next tick.
    } finally {
      clearTimeout(timeout)
      if (bgAbortRef.current === controller) bgAbortRef.current = null
    }
  }, [active, activeMailRef, batchedRead, clearDetail, fetchMails, loadDetail, serverTotal, syncActiveSummary, token])

  bgRefreshRef.current = refreshInBackground

  const hasFilters = Boolean(
    query.query || query.from || query.to || query.subject || query.unread || query.tagId || query.recipientDomain
  )
  const handleFullRefresh = useCallback(async () => {
    // Returning with a different query already triggers a full fetch below.
    if (presetFilters || (!wasActiveRef.current && hasFilters)) return
    await fetchMails(queryRef.current)
  }, [fetchMails, hasFilters, presetFilters])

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
      queryRef.current = next
      setQuery(next)
      void fetchMails(next, { resetOnSwitch: true })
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
      patchActiveTags(recipientKey, tagIds)
      if (busyRef.current.isRefreshing || queryRef.current.tagId) void fetchMails(queryRef.current)
    },
    [fetchMails, patchActiveTags]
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
      void loadDetail(initialPage.messages[0])
    }
  }, [catalogs, initialPage, loadDetail, token])

  useEffect(() => {
    const wasActive = wasActiveRef.current
    wasActiveRef.current = selected
    if (!selected || wasActive || presetFilters || !hasFilters) return
    const nextQuery: MailQuery = { ...DEFAULT_QUERY, sort: queryRef.current.sort }
    queryRef.current = nextQuery
    setQuery(nextQuery)
    void fetchMails(nextQuery, { resetOnSwitch: true })
  }, [selected, fetchMails, hasFilters, presetFilters])

  useEffect(() => {
    if (!presetFilters) return
    const nextQuery: MailQuery = { ...DEFAULT_QUERY, sort: queryRef.current.sort, ...presetFilters }
    queryRef.current = nextQuery
    setQuery(nextQuery)
    onPresetConsumed()
    void fetchMails(nextQuery, { resetOnSwitch: true })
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
      if (!canConsume) return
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
            evictCache(mail.id)
            const currentList = mailsRef.current
            const idx = currentList.findIndex((m) => m.id === mail.id)
            const remaining = currentList.filter((m) => m.id !== mail.id)
            setMails(remaining)
            setSelectedIds((prev) => prev.filter((id) => id !== mail.id))
            setServerTotal((prev) => Math.max(0, prev - 1))
            if (activeMailRef.current?.id === mail.id) {
              const nextMail = remaining[Math.max(0, Math.min(idx, remaining.length - 1))] || null
              if (nextMail) {
                void loadDetail(nextMail)
              } else {
                clearDetail()
                setMobileDrawerOpen(false)
              }
            }
            if (busyRef.current.isRefreshing) void fetchMails(queryRef.current)
            onStatsDirty()
            onNotify('邮件已删除', 'success')
          } catch {
            onNotify('删除失败', 'error')
          }
        },
      })
    },
    [
      activeMailRef,
      canConsume,
      clearDetail,
      confirm,
      evictCache,
      fetchMails,
      loadDetail,
      onNotify,
      onStatsDirty,
      token,
    ]
  )

  const handleBatchDelete = useCallback(() => {
    if (!canConsume || selectedIds.length === 0) return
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
          idsToDelete.forEach((id) => evictCache(id))
          onStatsDirty()
          onNotify(`已删除 ${result.deleted_count || 0} 封邮件`, 'success')
          void fetchMails(queryRef.current)
        } catch {
          onNotify('批量删除失败，请重试', 'error')
        }
      },
    })
  }, [canConsume, confirm, evictCache, fetchMails, onNotify, onStatsDirty, selectedIds, token])

  const handleBatchRead = useCallback(() => {
    if (!canConsume || selectedIds.length === 0) return
    selectedIds.forEach((id) => {
      const m = mailsRef.current.find((item) => item.id === id)
      batchedRead.queue(id, Boolean(m?.is_read))
    })
    setSelectedIds([])
  }, [batchedRead, canConsume, selectedIds])

  const handleKeyNavigate = useCallback(
    (direction: 1 | -1) => {
      const list = mailsRef.current
      if (list.length === 0) return
      const activeId = activeMailRef.current?.id
      const currentIdx = activeId ? list.findIndex((m) => m.id === activeId) : -1
      const nextIdx =
        currentIdx === -1
          ? direction > 0
            ? 0
            : list.length - 1
          : Math.max(0, Math.min(list.length - 1, currentIdx + direction))
      const target = list[nextIdx]
      if (target && target.id !== activeId) {
        setMobileDrawerOpen(true)
        void loadDetail(target, { debounceMs: 160, markRead: true })
      }
    },
    [activeMailRef, loadDetail]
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
    queryRef.current = next
    setQuery(next)
    void fetchMails(next, { resetOnSwitch: true })
  }, [fetchMails])

  const handleOpenSearchDialog = useCallback(() => setSearchDialogOpen(true), [])
  const handleOpenTagsDialog = useCallback(() => {
    catalogs.clearTagError()
    setTagsDialogOpen(true)
  }, [catalogs])
  useEffect(() => {
    if (!active || !mobileDrawerOpen || searchDialogOpen || cleanupRuleDraft) return
    const back = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && matchMedia('(max-width: 960px)').matches && !document.querySelector('[role="dialog"]')) setMobileDrawerOpen(false)
    }
    document.addEventListener('keydown', back)
    return () => document.removeEventListener('keydown', back)
  }, [active, mobileDrawerOpen, searchDialogOpen, cleanupRuleDraft])

  const handleCloseMobile = useCallback(() => setMobileDrawerOpen(false), [])
  const handleFilterAddress = useCallback(
    (field: 'from' | 'to', address: string) => updateQuery({ [field]: address }),
    [updateQuery]
  )
  const handleCreateCleanupRule = useCallback((mail: MailDetail) => {
    const storedSender = extractEmailAddress(mail.sender) || mail.sender || ''
    setCleanupRuleDraft({
      ...EMPTY_RULE_DRAFT,
      name: storedSender ? `清理 ${storedSender}` : `清理 ${mail.subject || '指定邮件'}`.slice(0, 48),
      sender_contains: storedSender,
    })
  }, [])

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
    <MailWorkspace preferences={preferences}>
      <MailList
        mails={mails}
        activeMailId={activeMail?.id ?? null}
        selectedIds={selectedIds}
        query={query}
        tags={catalogs.tags}
        domains={catalogs.domains}
        serverTotal={serverTotal}
        hasMore={hasMore}
        isRefreshing={isRefreshing}
        loadingMore={loadingMore}
        failed={failed}
        hasNewMailHint={hasNewMailHint}
        canAdmin={canAdmin}
        canConsume={canConsume}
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
        key={`${activeMail?.id}-${preferences.remoteImages}-${preferences.preferText}`}
        preferences={preferences}
        visible={active}
        sending={sending}
        onCompose={onCompose}
        activeMail={activeMail}
        detail={detail}
        loading={detailLoading}
        previous={!!activeMail && mails[0]?.id !== activeMail.id}
        next={!!activeMail && mails.at(-1)?.id !== activeMail.id}
        move={handleKeyNavigate}
        mobileOpen={mobileDrawerOpen}
        canAdmin={canAdmin}
        canConsume={canConsume}
        tags={catalogs.tags}
        tagBusy={catalogs.tagBusy}
        onCloseMobile={handleCloseMobile}
        onFilterAddress={handleFilterAddress}
        onDeleteMail={handleDeleteMail}
        onCreateCleanupRule={canAdmin ? handleCreateCleanupRule : undefined}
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

      {cleanupRuleDraft && (
        <CleanupRuleDialog
          token={token}
          initialDraft={cleanupRuleDraft}
          onSaved={async () => {
            setCleanupRuleDraft(null)
            onNotify('清理规则已创建，将在下轮治理或手动执行时生效', 'success')
          }}
          onClose={() => setCleanupRuleDraft(null)}
          onNotify={onNotify}
        />
      )}

      <ConfirmDialog {...dialogProps} />
    </MailWorkspace>
  )
}
