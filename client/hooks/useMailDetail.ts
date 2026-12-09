import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { getMessageDetail } from '../api/messages'
import type { MailDetail, MailSummary } from '../api/types'

const DETAIL_CACHE_LIMIT = 20
const DETAIL_TIMEOUT_MS = 15000

interface UseMailDetailOptions {
  token: string
  initialMail: MailSummary | null
  isReadConfirmed: (id: number) => boolean
  onActivated?: (mail: MailSummary) => void
  onError: (message: string) => void
}

export function useMailDetail({
  token,
  initialMail,
  isReadConfirmed,
  onActivated,
  onError,
}: UseMailDetailOptions) {
  const [activeMail, setActiveMail] = useState<MailSummary | null>(initialMail)
  const [detail, setDetail] = useState<MailDetail | null>(null)
  const [loading, setLoading] = useState(false)

  const cacheRef = useRef<Map<number, MailDetail>>(new Map())
  const abortRef = useRef<AbortController | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeMailRef = useRef<MailSummary | null>(activeMail)
  activeMailRef.current = activeMail
  const detailIdRef = useRef<number | null>(null)
  detailIdRef.current = detail?.id ?? null

  const isConfirmedRef = useRef(isReadConfirmed)
  isConfirmedRef.current = isReadConfirmed
  const activatedRef = useRef(onActivated)
  activatedRef.current = onActivated
  const errorRef = useRef(onError)
  errorRef.current = onError

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
      abortRef.current?.abort()
    }
  }, [])

  const fetchDetailNow = useCallback(
    async (mail: MailSummary, markRead: boolean) => {
      if (markRead) activatedRef.current?.(mail)
      const controller = new AbortController()
      abortRef.current = controller
      let timedOut = false
      const timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, DETAIL_TIMEOUT_MS)
      try {
        const data = await getMessageDetail(token, mail.id, { signal: controller.signal })
        if (abortRef.current !== controller) return
        const nextDetail = data.message || null
        if (nextDetail) {
          cacheRef.current.set(mail.id, nextDetail)
          if (cacheRef.current.size > DETAIL_CACHE_LIMIT) {
            const oldestKey = cacheRef.current.keys().next().value
            if (oldestKey !== undefined) cacheRef.current.delete(oldestKey)
          }
        }
        setDetail(nextDetail)
      } catch (err) {
        if (abortRef.current !== controller || (!timedOut && controller.signal.aborted)) return
        setDetail(null)
        if (err instanceof ApiError && err.status === 429) {
          errorRef.current('切换过于频繁，请稍候片刻再试')
        } else {
          errorRef.current(timedOut ? '邮件加载超时，请重试' : '邮件详情加载失败')
        }
      } finally {
        clearTimeout(timeout)
        if (abortRef.current === controller) {
          abortRef.current = null
          setLoading(false)
        }
      }
    },
    [token]
  )

  const loadDetail = useCallback(
    async (mail: MailSummary, options: { debounceMs?: number; markRead?: boolean } = {}) => {
      const markRead = options.markRead === true
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      abortRef.current?.abort()
      abortRef.current = null
      setActiveMail(mail)
      const cached = cacheRef.current.get(mail.id)
      if (cached) {
        cacheRef.current.delete(mail.id)
        cacheRef.current.set(mail.id, cached)
        setDetail({
          ...cached,
          is_read: Boolean(mail.is_read || isConfirmedRef.current(mail.id)),
        })
        setLoading(false)
        if (markRead) activatedRef.current?.(mail)
        return
      }

      setLoading(true)
      const delay = options.debounceMs || 0
      if (delay > 0) {
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null
          void fetchDetailNow(mail, markRead)
        }, delay)
        return
      }
      await fetchDetailNow(mail, markRead)
    },
    [fetchDetailNow]
  )

  const clearDetail = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    abortRef.current?.abort()
    abortRef.current = null
    setLoading(false)
    setActiveMail(null)
    setDetail(null)
  }, [])

  const hasLoadedDetail = useCallback((id: number) => detailIdRef.current === id, [])

  const syncActiveSummary = useCallback((mail: MailSummary) => {
    setActiveMail(mail)
    setDetail((prev) =>
      prev && prev.id === mail.id ? { ...prev, is_read: Boolean(mail.is_read) } : prev
    )
  }, [])

  const evictCache = useCallback((id: number) => {
    cacheRef.current.delete(id)
  }, [])

  const patchActiveRead = useCallback((ids: Set<number>) => {
    setActiveMail((prev) => (prev && ids.has(prev.id) ? { ...prev, is_read: 1 } : prev))
    setDetail((prev) => (prev && ids.has(prev.id) ? { ...prev, is_read: 1 } : prev))
  }, [])

  const patchActiveTags = useCallback((recipientKey: string, tagIds: number[]) => {
    setActiveMail((prev) =>
      prev && prev.recipient_key === recipientKey ? { ...prev, tag_ids: tagIds } : prev
    )
  }, [])

  return useMemo(
    () => ({
      activeMail,
      activeMailRef,
      detail,
      loading,
      setActiveMail,
      loadDetail,
      clearDetail,
      hasLoadedDetail,
      syncActiveSummary,
      evictCache,
      patchActiveRead,
      patchActiveTags,
    }),
    [
      activeMail,
      clearDetail,
      detail,
      evictCache,
      hasLoadedDetail,
      loadDetail,
      loading,
      patchActiveRead,
      patchActiveTags,
      syncActiveSummary,
    ]
  )
}
