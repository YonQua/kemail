import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { issueInboxPushTicket } from '../api/messages'

export type PushStatus = 'disconnected' | 'connecting' | 'connected' | 'disabled'

interface UseInboxPushOptions {
  enabled: boolean
  token: string
  onInboxChange: (event: 'mail.arrived' | 'mail.deleted' | 'sync') => void
}

export function useInboxPush({
  enabled,
  token,
  onInboxChange,
}: UseInboxPushOptions): PushStatus {
  const [status, setStatus] = useState<PushStatus>('disconnected')
  const changeRef = useRef(onInboxChange)
  changeRef.current = onInboxChange

  useEffect(() => {
    if (!enabled || !token) {
      setStatus('disconnected')
      return
    }

    let disposed = false
    let socket: WebSocket | null = null
    let abortController: AbortController | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null
    let renewalTimer: ReturnType<typeof setTimeout> | null = null
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null
    let connected = false
    let failures = 0

    const clearTimers = () => {
      if (retryTimer) clearTimeout(retryTimer)
      if (deadlineTimer) clearTimeout(deadlineTimer)
      if (renewalTimer) clearTimeout(renewalTimer)
      if (heartbeatTimer) clearInterval(heartbeatTimer)
      retryTimer = null
      deadlineTimer = null
      renewalTimer = null
      heartbeatTimer = null
    }

    const closeCurrent = () => {
      clearTimers()
      abortController?.abort()
      abortController = null
      const currentSocket = socket
      socket = null
      currentSocket?.close()
    }

    const fail = (disabled = false) => {
      if (disposed) return
      const wasConnected = connected
      connected = false
      closeCurrent()
      if (wasConnected) changeRef.current('sync')
      if (disabled) {
        setStatus('disabled')
        return
      }
      setStatus('disconnected')
      const delay = Math.min(60000, 1000 * 2 ** Math.min(failures++, 6))
      retryTimer = setTimeout(() => {
        void connect()
      }, delay * (0.75 + Math.random() * 0.25))
    }

    const connect = async () => {
      if (disposed) return
      setStatus('connecting')
      const controller = new AbortController()
      abortController = controller
      deadlineTimer = setTimeout(() => fail(false), 10000)

      try {
        const { ticket } = await issueInboxPushTicket(token, { signal: controller.signal })
        if (disposed || controller.signal.aborted) return
        abortController = null

        const url = new URL('/api/admin/inbox/push', window.location.href)
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        const ws = new WebSocket(url, ['kemail.inbox.v1', ticket])
        socket = ws
        const isCurrent = () => !disposed && socket === ws

        ws.onopen = () => {
          if (!isCurrent()) return
          if (deadlineTimer) clearTimeout(deadlineTimer)
          deadlineTimer = null
          connected = true
          failures = 0
          setStatus('connected')
          // Cover the window between initial fetch and subscription activation.
          changeRef.current('sync')

          heartbeatTimer = setInterval(() => {
            if (!isCurrent()) return
            deadlineTimer = setTimeout(() => fail(false), 10000)
            try {
              ws.send('ping')
            } catch {
              fail(false)
            }
          }, 120000)

          renewalTimer = setTimeout(() => {
            if (!isCurrent()) return
            closeCurrent()
            connected = false
            setStatus('connecting')
            void connect()
          }, 59 * 60000)
        }

        ws.onmessage = (event) => {
          if (!isCurrent()) return
          if (event.data === 'pong' && deadlineTimer) {
            clearTimeout(deadlineTimer)
            deadlineTimer = null
          }
          if (event.data === 'mail.arrived' || event.data === 'mail.deleted') {
            changeRef.current(event.data)
          }
        }

        ws.onclose = ws.onerror = () => {
          if (isCurrent()) fail(false)
        }
      } catch (error) {
        if (disposed || controller.signal.aborted) return
        const isDisabled = error instanceof ApiError && error.code === 'inbox_push_disabled'
        fail(isDisabled)
      }
    }

    void connect()

    return () => {
      disposed = true
      connected = false
      closeCurrent()
    }
  }, [enabled, token])

  return status
}
