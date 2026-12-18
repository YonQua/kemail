import { useMemo } from 'react'

interface MailHtmlFrameProps {
  html: string
  mailId: number
  allowRemote: boolean
}

export function hasRemoteMediaUrls(html?: string): boolean {
  if (!html || !html.includes('//')) return false
  // Template contents stay inert while we inspect image sources.
  const template = document.createElement('template')
  template.innerHTML = html
  const images = template.content.querySelectorAll('img, picture source, [background], [style], style')
  return Array.from(images).some((node) =>
    /url\(\s*['"]?(?:https:)?\/\//i.test(node.tagName === 'STYLE' ? node.textContent || '' : node.getAttribute('style') || '') ||
    ['src', 'srcset', 'background'].some((attr) =>
      /(?:^|[\s,])(?:https:)?\/\//i.test(node.getAttribute(attr) || '')
    )
  )
}

function buildSafeHtmlDocument(htmlStr: string, allowRemoteMedia: boolean): string {
  const safeBody = String(htmlStr || '')
  if (!safeBody) return ''

  const sanitizedBody = safeBody
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/\s+(href|src)\s*=\s*(['"])\s*javascript:[\s\S]*?\2/gi, ' $1="#"')
    .replace(/\s+(href|src)\s*=\s*javascript:[^\s>]+/gi, ' $1="#"')

  const normalizedBody = sanitizedBody.replace(/<a\b([^>]*?)>/gi, (_match, rawAttrs: string) => {
    let attrs = rawAttrs || ''
    if (/target\s*=/i.test(attrs)) {
      attrs = attrs.replace(/target\s*=\s*(['"]?)[^'"\s>]+\1?/i, 'target="_blank"')
    } else {
      attrs += ' target="_blank"'
    }
    if (/rel\s*=/i.test(attrs)) {
      const relMatch = attrs.match(/rel\s*=\s*(['"])(.*?)\1/i)
      if (relMatch) {
        const tokens = new Set(relMatch[2].split(/\s+/).filter(Boolean))
        tokens.add('noopener')
        tokens.add('noreferrer')
        attrs = attrs.replace(/rel\s*=\s*(['"])(.*?)\1/i, `rel="${Array.from(tokens).join(' ')}"`)
      }
    } else {
      attrs += ' rel="noopener noreferrer"'
    }
    return `<a${attrs}>`
  })

  const imgSrc = allowRemoteMedia ? 'https: data: cid:' : 'data: cid:'
  const csp =
    `default-src 'none'; script-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src 'none'; connect-src 'none'; media-src data: cid:; frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '<meta name="referrer" content="no-referrer" />',
    `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
    '<style>html{margin:0;padding:0;box-sizing:border-box}body{margin:0;padding:16px 20px;max-width:100%;overflow-x:auto;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;font-size:14.5px;line-height:1.7;color:#0f172a;word-break:break-word}img{max-width:100% !important;height:auto !important}table{max-width:100% !important}@media(max-width:600px){body{padding:12px 14px;font-size:15px}}</style>',
    '</head>',
    `<body>${normalizedBody}</body>`,
    '</html>',
  ].join('')
}

export function MailHtmlFrame({ html, mailId, allowRemote }: MailHtmlFrameProps) {
  const srcDoc = useMemo(() => buildSafeHtmlDocument(html, allowRemote), [html, allowRemote])

  return (
    <iframe
      key={`${mailId}-${allowRemote ? 'remote' : 'blocked'}`}
      className="mail-iframe"
      aria-label="邮件 HTML 正文"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
    />
  )
}
