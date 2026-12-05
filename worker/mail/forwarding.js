import { normalizeHeaders, normalizeOriginalAddress } from '../shared/text.js'

function singleMailbox(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  const match = /^(?:"(?:[^"\\]|\\.)*"|[^<>,"]*)\s*<([^<>]+)>$/.exec(text)
  return normalizeOriginalAddress(match?.[1] ?? text)
}

export function resolveOriginalMailAddresses(headers, fallbackSender) {
  const candidate = typeof headers?.get === 'function' ? headers.get('from') ?? fallbackSender : null
  if (candidate !== null && !String(candidate || '').toLowerCase().includes('@duck.com') &&
      !String(fallbackSender || '').toLowerCase().includes('@duck.com')) return null

  const fields = normalizeHeaders(headers)
  const values = (name) => fields.filter(({ key }) => key.toLowerCase() === name).map(({ value }) => value)
  const from = values('from')
  if (from.length > 1) return null
  // Existing Duck deliveries can have an empty From header but a parsed relay sender.
  const sender = from[0]?.trim() ? singleMailbox(from[0]) : singleMailbox(fallbackSender)
  if (!sender.endsWith('@duck.com') || !sender.includes('_at_')) return null

  const original = (name) => {
    const matches = values(name)
    return matches.length === 1 ? singleMailbox(matches[0]) : ''
  }
  const recipient = original('duck-original-to')
  if (!recipient.endsWith('@duck.com') || !sender.endsWith('_' + recipient)) return null
  return { original_sender: original('duck-original-from') || null, original_recipient: recipient }
}
