import { jsonResponse } from '../http/response.js'

const PROTOCOL = 'kemail.inbox.v1'
const encoder = new TextEncoder()

function hub(env) {
  return env.INBOX_PUSH?.getByName('inbox')
}

function signingKey(env, role) {
  const secret = role === 'admin' ? env.ADMIN_API_KEY : env.READ_API_KEY
  if (!secret) return null
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function issueInboxTicket({ env, role, url }) {
  if (!env.INBOX_PUSH) return jsonResponse({ ok: false, code: 'inbox_push_disabled' }, 503)
  const payload = 'ticket.' + role + '.' + (Date.now() + 60000) + '.' + crypto.randomUUID()
  const signature = await crypto.subtle.sign('HMAC', await signingKey(env, role), encoder.encode(url.origin + '/' + payload))
  const hex = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
  return jsonResponse({ ok: true, ticket: payload + '.' + hex })
}

export async function verifyInboxUpgrade(request, env, url) {
  if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
      request.headers.get('Origin') !== url.origin) return null
  const protocols = request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(value => value.trim())
  if (protocols?.length !== 2 || protocols[0] !== PROTOCOL) return null
  const match = /^(ticket\.(admin|read)\.(\d{13})\.[a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(protocols[1])
  if (!match || Number(match[3]) <= Date.now()) return null
  const key = await signingKey(env, match[2])
  const signature = Uint8Array.from(match[4].match(/../g), hex => parseInt(hex, 16))
  if (!key || !await crypto.subtle.verify('HMAC', key, signature, encoder.encode(url.origin + '/' + match[1]))) return null
  return match[2] === 'admin' ? env.ADMIN_API_KEY : env.READ_API_KEY
}

export function openInboxSocket(env) {
  const target = hub(env)
  return target ? target.fetch('https://inbox.internal/connect', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': PROTOCOL },
  }) : jsonResponse({ ok: false, code: 'inbox_push_disabled', error: 'Inbox push unavailable' }, 503)
}

export async function notifyInbox(env, event = 'mail.arrived') {
  const target = hub(env)
  if (!target) return
  const path = event === 'mail.deleted' ? '/notify/deleted' : '/notify'
  const response = await target.fetch(`https://inbox.internal${path}`, { method: 'POST' })
  if (!response.ok) throw new Error('Inbox notification failed')
}

export class InboxPush {
  constructor(state) {
    this.state = state
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  activeSockets() {
    const now = Date.now()
    return this.state.getWebSockets().filter(socket => {
      if (socket.readyState !== 1) return false
      if (socket.deserializeAttachment() > now) return true
      this.closeSocket(socket, 1000)
      return false
    })
  }

  fetch(request) {
    const path = new URL(request.url).pathname
    if ((path === '/notify' || path === '/notify/deleted') && request.method === 'POST') {
      const event = path === '/notify/deleted' ? 'mail.deleted' : 'mail.arrived'
      for (const socket of this.activeSockets()) {
        try {
          socket.send(event)
        } catch {
          this.closeSocket(socket, 1011)
        }
      }
      return new Response(null, { status: 204 })
    }
    if (path !== '/connect') return new Response(null, { status: 404 })
    if (this.activeSockets().length >= 64) return new Response(null, { status: 503 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.state.acceptWebSocket(server)
    server.serializeAttachment(Date.now() + 3600000)
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': PROTOCOL },
    })
  }

  closeSocket(socket, code) {
    if (socket.readyState === 3) return
    const valid = code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)
    try {
      socket.close(valid ? code : 1000)
    } catch {
      // A socket can finish closing before the close frame is sent.
    }
  }

  webSocketMessage(socket) {
    this.closeSocket(socket, 1008)
  }

  webSocketClose(socket, code) {
    this.closeSocket(socket, code)
  }

  webSocketError(socket) {
    this.closeSocket(socket, 1011)
  }
}
