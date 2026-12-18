// Structured parsers can discard quoting, repeated fields and Message-ID brackets.
export function replyHeaders(headers, source) {
  const end = source?.search(/\r?\n\r?\n/)
  if (end == null || end < 0) return headers
  const relevant = /^(from|reply-to|message-id)$/i
  const fields = headers.filter(({ key }) => !relevant.test(key))
  for (const line of source.slice(0, end).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    const key = line.slice(0, colon).trim()
    if (colon > 0 && relevant.test(key)) fields.push({ key, value: line.slice(colon + 1).trim() })
  }
  return fields
}
