import { useLayoutEffect, useRef, useState } from 'react'
import { Bold, Italic, Underline, List, ListOrdered, Quote, Link2, RemoveFormatting } from 'lucide-react'
import type { Draft } from '../../api/outbound'

type Body = Pick<Draft, 'body' | 'html_body'>

const tools = [
  ['bold', '加粗', Bold], ['italic', '斜体', Italic], ['underline', '下划线', Underline],
  ['insertUnorderedList', '项目列表', List], ['insertOrderedList', '编号列表', ListOrdered],
  ['formatBlock', '引用', Quote], ['createLink', '插入链接', Link2], ['removeFormat', '清除格式', RemoveFormatting],
] as const

function safeUrl(value: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
}

// Rebuild the allowed elements without retaining browser styles or event attributes.
function copyBody(source: Node, target: Node) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) target.appendChild(node.cloneNode())
    if (!(node instanceof HTMLElement)) continue
    const tag = node.localName === 'strike' ? 's' : node.localName
    const href = tag === 'a' && safeUrl(node.getAttribute('href') || '')
    if (!href && !/^(b|i|u|s|div|p|br|ul|ol|li|blockquote|strong|em)$/.test(tag)) {
      copyBody(node, target)
      continue
    }
    const child = document.createElement(tag)
    if (href) child.setAttribute('href', href)
    target.appendChild(child)
    copyBody(node, child)
  }
}

function loadBody(el: HTMLElement, draft: Body) {
  if (!draft.html_body) {
    el.innerText = draft.body
    return
  }
  const template = document.createElement('template')
  template.innerHTML = draft.html_body
  el.replaceChildren()
  copyBody(template.content, el)
}

export function MessageBody({ message }: { message: Body }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    loadBody(el, message)
    for (const link of el.querySelectorAll('a')) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }, [message.body, message.html_body])
  return <div className="mail-prose" ref={ref} />
}

export function serializeBody(el: HTMLDivElement) {
  const clean = document.createElement('div')
  copyBody(el, clean)
  return clean.innerHTML
}

export function RichBody({ draft, disabled, change, editor: ref }: {
  draft: Body
  disabled: boolean
  change: (body: string) => void
  editor: React.RefObject<HTMLDivElement | null>
}) {
  const initial = useRef(draft)
  const [error, setError] = useState('')
  useLayoutEffect(() => { loadBody(ref.current!, initial.current) }, [])

  function update() {
    const body = ref.current!.innerText
    change(body)
    setError(body.length > 100000 ? '正文超过 10 万字符' : '')
  }

  function format(cmd: string) {
    const el = ref.current!
    el.focus()
    let value = ''
    if (cmd === 'formatBlock') value = document.queryCommandValue(cmd) === 'blockquote' ? 'div' : 'blockquote'
    if (cmd === 'createLink') {
      const address = window.prompt('输入链接地址（https:// 或 http://）', 'https://')
      if (address === null) return
      value = safeUrl(address)
      if (!value) return setError('请输入有效的 HTTP 或 HTTPS 链接')
      if (window.getSelection()?.isCollapsed) {
        const link = document.createElement('a')
        link.href = value
        link.textContent = value
        cmd = 'insertHTML'
        value = link.outerHTML
      }
    }
    document.execCommand(cmd, false, value)
  }

  return <>
    <div className="compose-tools" role="group" aria-label="正文格式">
      {tools.map(([cmd, label, Icon]) => <button key={cmd} type="button" className="btn btn-ghost btn-icon"
        title={label} aria-label={label} onMouseDown={e => e.preventDefault()} onClick={() => format(cmd)}>
        <Icon size={16} />
      </button>)}
    </div>
    {error && <div role="alert">{error}</div>}
    <div className="mail-prose compose-editor" ref={ref} contentEditable={!disabled} role="textbox"
      aria-label="正文" aria-multiline="true" onInput={update} onDrop={e => e.preventDefault()}
      onPaste={e => {
        e.preventDefault()
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
      }} />
  </>
}
