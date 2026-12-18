export function validMessageId(id) {
  return typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
}

// Accept only the canonical markup emitted by the editor, never arbitrary HTML.
export function validBodyHtml(html) {
  if (html == null) return true
  if (typeof html !== 'string' || html.length > 400000 || html.includes('\0')) return false
  const stack = []
  const tokens = /[^<]+|<br>|<(\/?)(b|i|u|s|div|p|ul|ol|li|blockquote|strong|em)>|<a href="(https?:\/\/[^"<>\s]+)">|<\/a>/gy
  let offset = 0
  while (offset < html.length) {
    const match = tokens.exec(html)
    if (!match) return false
    offset = tokens.lastIndex
    const [token, closing, name, href] = match
    if (token[0] !== '<' || token === '<br>') continue
    if (closing || token === '</a>') {
      if (stack.pop() !== (name || 'a')) return false
    } else {
      if (stack.length >= 64 || (href && !URL.canParse(href))) return false
      stack.push(name || 'a')
    }
  }
  return !stack.length
}
