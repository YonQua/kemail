import { useCallback, useEffect, useRef, useState } from 'react'
import { useInboxPush, type PushStatus } from './useInboxPush'

const POLLING_INTERVAL_MS = 60000
const CONNECTED_FALLBACK_INTERVAL_MS = 15 * 60000

interface UseInboxSyncOptions {
  active: boolean
  token: string
  refreshNonce: number
  onBackgroundRefresh: (arrivalsOnly?: boolean) => Promise<void>
  onFullRefresh: () => Promise<void>
  onStatusChange: (status: PushStatus) => void
}

export function useInboxSync({
  active,
  token,
  refreshNonce,
  onBackgroundRefresh,
  onFullRefresh,
  onStatusChange,
}: UseInboxSyncOptions): PushStatus {
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible')
  const bgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const coalesceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPushAtRef = useRef(0)
  const lastRefreshNonceRef = useRef(refreshNonce)
  const pendingFullRefreshRef = useRef(false)

  const bgRefreshRef = useRef(onBackgroundRefresh)
  bgRefreshRef.current = onBackgroundRefresh
  const fullRefreshRef = useRef(onFullRefresh)
  fullRefreshRef.current = onFullRefresh

  const clearCoalesceTimer = useCallback(() => {
    if (coalesceTimerRef.current) {
      clearTimeout(coalesceTimerRef.current)
      coalesceTimerRef.current = null
    }
  }, [])

  const scheduleCoalescedRefresh = useCallback((arrivalsOnly: boolean) => {
    // A reconnect must also reconcile deletions missed while offline.
    if (coalesceTimerRef.current && arrivalsOnly) return
    clearCoalesceTimer()
    const delay = Math.max(500, lastPushAtRef.current + 5000 - Date.now())
    coalesceTimerRef.current = setTimeout(() => {
      coalesceTimerRef.current = null
      lastPushAtRef.current = Date.now()
      void bgRefreshRef.current(arrivalsOnly)
    }, delay)
  }, [clearCoalesceTimer])

  useEffect(() => {
    const onVisibility = () => {
      const visible = document.visibilityState === 'visible'
      setPageVisible(visible)
      if (active && visible) void bgRefreshRef.current()
    }
    const onPageHide = () => setPageVisible(false)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [active])

  const pushStatus = useInboxPush({
    enabled: active && pageVisible,
    token,
    onInboxChange(event) {
      if (event === 'mail.deleted') {
        clearCoalesceTimer()
        void fullRefreshRef.current()
      } else {
        scheduleCoalescedRefresh(event === 'mail.arrived')
      }
    },
  })

  useEffect(() => {
    onStatusChange(pushStatus)
  }, [onStatusChange, pushStatus])

  // Clear coalesced push refresh only when inbox leaves foreground or unmounts,
  // NOT when pushStatus transitions to 'connected' (so post-handshake catch-up fires).
  useEffect(() => {
    if (!active || !pageVisible) {
      clearCoalesceTimer()
    }
    return clearCoalesceTimer
  }, [active, clearCoalesceTimer, pageVisible])

  // Re-arm fallback polling only when actual online state (connected vs not) changes,
  // preventing connecting <-> disconnected retry jitter from resetting the 60s timer.
  const isConnected = pushStatus === 'connected'
  useEffect(() => {
    if (!active || !pageVisible) return
    const interval = isConnected ? CONNECTED_FALLBACK_INTERVAL_MS : POLLING_INTERVAL_MS
    let cancelled = false
    const arm = () => {
      if (cancelled) return
      if (bgTimerRef.current) clearTimeout(bgTimerRef.current)
      bgTimerRef.current = setTimeout(() => {
        void bgRefreshRef.current().finally(arm)
      }, interval)
    }
    arm()
    return () => {
      cancelled = true
      if (bgTimerRef.current) {
        clearTimeout(bgTimerRef.current)
        bgTimerRef.current = null
      }
    }
  }, [active, isConnected, pageVisible])

  // Governance mutations increment refreshNonce while user may be on another tab;
  // defer a full list fetch until inbox is active again (after_id only detects new mail).
  useEffect(() => {
    if (refreshNonce !== lastRefreshNonceRef.current) {
      lastRefreshNonceRef.current = refreshNonce
      pendingFullRefreshRef.current = true
    }
    if (active && pendingFullRefreshRef.current) {
      pendingFullRefreshRef.current = false
      void fullRefreshRef.current()
    }
  }, [active, refreshNonce])

  return pushStatus
}
