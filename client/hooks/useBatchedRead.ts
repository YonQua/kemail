import { useCallback, useEffect, useMemo, useRef } from 'react'
import { ApiError } from '../api/client'
import { markMessagesRead } from '../api/messages'

const BATCH_DELAY_MS = 150
const INTERVAL_MS = 1100
const MAX_BATCH = 100

interface UseBatchedReadOptions {
  token: string
  canWrite: boolean
  onCommitted: (ids: number[]) => void
  onError: (message: string) => void
}

export function useBatchedRead({
  token,
  canWrite,
  onCommitted,
  onError,
}: UseBatchedReadOptions) {
  const pendingRef = useRef<Set<number>>(new Set())
  const inflightRef = useRef<Set<number>>(new Set())
  const confirmedRef = useRef<Set<number>>(new Set())
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notBeforeRef = useRef<number>(0)
  const epochRef = useRef<number>(0)

  const committedRef = useRef(onCommitted)
  const errorRef = useRef(onError)
  committedRef.current = onCommitted
  errorRef.current = onError

  const reset = useCallback(() => {
    epochRef.current += 1
    notBeforeRef.current = 0
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    pendingRef.current.clear()
    inflightRef.current.clear()
    confirmedRef.current.clear()
  }, [])

  const clearConfirmed = useCallback(() => {
    confirmedRef.current.clear()
  }, [])

  const isConfirmed = useCallback((id: number) => confirmedRef.current.has(id), [])

  const flushRef = useRef<() => Promise<void>>(async () => {})

  const schedule = useCallback(() => {
    if (timerRef.current !== null || inflightRef.current.size > 0 || pendingRef.current.size === 0) {
      return
    }
    const delay = Math.max(BATCH_DELAY_MS, notBeforeRef.current - Date.now())
    timerRef.current = setTimeout(() => {
      void flushRef.current()
    }, delay)
  }, [])

  const flush = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    if (!canWrite || !token || pendingRef.current.size === 0 || inflightRef.current.size > 0) return
    if (Date.now() < notBeforeRef.current) {
      schedule()
      return
    }

    const epoch = epochRef.current
    const ids = Array.from(pendingRef.current).slice(0, MAX_BATCH)
    ids.forEach((id) => {
      pendingRef.current.delete(id)
      inflightRef.current.add(id)
    })
    notBeforeRef.current = Date.now() + INTERVAL_MS

    try {
      await markMessagesRead(token, ids, { read: 1, keepalive: true })
      if (epoch !== epochRef.current) return
      ids.forEach((id) => confirmedRef.current.add(id))
      committedRef.current(ids)
    } catch (error) {
      if (epoch !== epochRef.current) return
      if (error instanceof ApiError && error.status === 429) {
        ids.forEach((id) => pendingRef.current.add(id))
        const retry = error.retryAfterSeconds > 0 ? error.retryAfterSeconds : 60
        notBeforeRef.current = Date.now() + retry * 1000
        errorRef.current('标记已读暂时受限，将在限制解除后重试')
      } else {
        errorRef.current('标记阅读失败，请重新打开邮件或批量标记重试')
      }
    } finally {
      if (epoch === epochRef.current) {
        inflightRef.current.clear()
        schedule()
      }
    }
  }, [canWrite, schedule, token])

  flushRef.current = flush

  const queue = useCallback(
    (mailId: number, alreadyRead: boolean) => {
      if (!canWrite || !token || !Number.isSafeInteger(mailId) || mailId < 1) return
      if (alreadyRead || confirmedRef.current.has(mailId) || inflightRef.current.has(mailId)) return
      pendingRef.current.add(mailId)
      schedule()
    },
    [canWrite, schedule, token]
  )

  useEffect(() => {
    const handlePageHide = () => {
      void flush()
    }
    const handleVisibility = () => {
      if (document.hidden) void flush()
    }
    window.addEventListener('pagehide', handlePageHide)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener('pagehide', handlePageHide)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [flush])

  useEffect(() => reset, [reset, token])

  return useMemo(
    () => ({ queue, flush, reset, clearConfirmed, isConfirmed }),
    [clearConfirmed, flush, isConfirmed, queue, reset]
  )
}
