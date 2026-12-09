import { useCallback, useMemo, useRef, useState } from 'react'
import { getMessageDetail } from '../api/messages'
import type { MailDetail, MailSummary } from '../api/types'

const DETAIL_CACHE_LIMIT = 20
const DETAIL_TIMEOUT_MS = 15000

interface UseMailDetailOptions {
  token: string
  initialMail: MailSummary | null
  isReadConfirmed: (id: number) => boolean
  onError: (message: string) => void
}

export function useMailDetail({
  token,
  initialMail,
  isReadConfirmed,
  onError,
}: UseMailDetailOptions) {
  const [activeMail, setActiveMail] = useState<MailSummary | null>(initialMail)
  const [detail, setDetail] = useState<MailDetail | null>(null)
  const [loading, setLoading] = useState(false)

  const cacheRef = useRef<Map<number, MailDetail>>(new Map())
  const abortRef = useRef<AbortController | null>(null)
  const activeMailRef = useRef<MailSummary | null>(activeMail)
  activeMailRef.current = activeMail

  const isConfirmedRef = useRef(isReadConfirmed)
  isConfirmedRef.current = isReadConfirmed
  const errorRef = useRef(onError)
  errorRef.current = onError

  const loadDetail = useCallback(
    async (mail: MailSummary) => {
      abortRef.current?.abort()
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
        return
      }

      setLoading(true)
      const controller = new AbortController()
      abortRef.current = controller
      const timeout = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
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
      } catch {
        if (abortRef.current !== controller) return
        setDetail(null)
        errorRef.current(controller.signal.aborted ? '邮件加载超时，请重试' : '邮件详情加载失败')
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

  const clearDetail = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setLoading(false)
    setActiveMail(null)
    setDetail(null)
  }, [])

  const resetCache = useCallback(() => {
    abortRef.current?.abort()
    cacheRef.current.clear()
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
      resetCache,
      evictCache,
      patchActiveRead,
      patchActiveTags,
    }),
    [
      activeMail,
      clearDetail,
      detail,
      evictCache,
      loadDetail,
      loading,
      patchActiveRead,
      patchActiveTags,
      resetCache,
    ]
  )
}
