export function createInboxPush() {
  let session = null

  function stop() {
    const current = session
    session = null
    if (current) dispose(current)
  }

  function dispose(current) {
    clearTimeout(current.retry)
    clearTimeout(current.deadline)
    clearTimeout(current.renewal)
    clearInterval(current.heartbeat)
    current.request?.abort()
    const socket = current.socket
    current.socket = null
    socket?.close()
  }

  async function connect(current) {
    const request = new AbortController()
    current.request = request
    const fail = (disabled = false) => {
      if (session !== current) return
      const wasConnected = current.connected
      current.connected = false
      dispose(current)
      if (wasConnected) current.refresh()
      if (disabled) return
      const delay = Math.min(60000, 1000 * 2 ** Math.min(current.failures++, 6))
      current.retry = setTimeout(() => connect(current), delay * (0.75 + Math.random() * 0.25))
    }

    current.deadline = setTimeout(fail, 10000)
    try {
      const { ticket } = await current.fetch('/api/admin/inbox/push-ticket', {
        method: 'POST',
        signal: request.signal,
      })
      if (session !== current || request.signal.aborted) return
      current.request = null
      const url = new URL('/api/admin/inbox/push', location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(url, ['kemail.inbox.v1', ticket])
      current.socket = socket
      const isCurrent = () => session === current && current.socket === socket
      socket.onopen = () => {
        if (!isCurrent()) return
        clearTimeout(current.deadline)
        current.connected = true
        current.failures = 0
        current.refresh()
        current.heartbeat = setInterval(() => {
          if (!isCurrent()) return
          current.deadline = setTimeout(fail, 10000)
          try {
            socket.send('ping')
          } catch {
            fail()
          }
        }, 120000)
        current.renewal = setTimeout(() => {
          dispose(current)
          current.connected = false
          current.onRenewing()
          void connect(current)
        }, 59 * 60000)
      }
      socket.onmessage = event => {
        if (!isCurrent()) return
        if (event.data === 'pong') clearTimeout(current.deadline)
        if (event.data === 'mail.arrived') current.refresh()
      }
      socket.onclose = socket.onerror = () => {
        if (isCurrent()) fail()
      }
    } catch (error) {
      if (!request.signal.aborted) fail(error.code === 'inbox_push_disabled')
    }
  }

  return {
    start(fetch, refresh, onRenewing) {
      if (session) return
      session = { fetch, refresh, onRenewing, connected: false, failures: 0 }
      void connect(session)
    },
    stop,
    get connected() { return session?.connected === true },
  }
}
