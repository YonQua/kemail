import { addressParser } from 'postal-mime'
import { useEffect, useRef, useState } from 'react'
import { Send, Trash2 } from 'lucide-react'
import type { SendingDomains } from '../../hooks/useSendingDomains'
import { canSendFrom, mailbox, receiptLabel, outboundError, sendMessage, type Draft, type Receipt } from '../../api/outbound'
import { ApiError, extractEmailAddress } from '../../api/client'
import type { MailDetail } from '../../api/types'
import { RichBody, serializeBody } from './RichBody'
import './compose.css'

function singleHeader(mail: MailDetail, name: string) {
  const fields = mail.headers?.filter(h => h.key.toLowerCase() === name) ?? []
  if (!fields.length) return undefined
  return fields.length === 1 ? fields[0].value.trim() : ''
}

function replyRecipient(mail: MailDetail) {
  const source = singleHeader(mail, 'reply-to') ?? mail.original_sender ?? singleHeader(mail, 'from')
  if (!source) return ''
  try {
    const addresses = addressParser(source, { flatten: true })
    const address = addresses.length === 1 && addresses[0].address
    return address && mailbox.test(address) ? address : ''
  } catch {
    return ''
  }
}

function emptyDraft(): Draft {
  return { id: crypto.randomUUID(), revision: 0, sender: '', recipient: '', subject: '', body: '' }
}

export function forwardDraft(sender: string, subject: string, body: string): Draft {
  return { ...emptyDraft(), subject: 'Fwd: ' + subject,
    body: '\n\n---- 转发邮件 ----\n发件人：' + sender + '\n主题：' + subject + '\n\n' + body }
}

export function newDraft(mail?: MailDetail, forward = false): Draft {
  if (!mail) return emptyDraft()
  const sender = extractEmailAddress(mail.original_recipient || mail.recipient)
  const subject = mail.subject || ''
  if (forward) {
    const template = document.createElement('template')
    template.innerHTML = mail.content?.html || ''
    const body = mail.content?.text || template.content.textContent || ''
    return forwardDraft(mail.sender, subject, body)
  }
  const rawId = singleHeader(mail, 'message-id')
  const id = rawId?.includes('<') ? rawId : rawId && '<' + rawId + '>'
  return { ...emptyDraft(), replying: true, sender, recipient: replyRecipient(mail),
    subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject,
    reply_id: id && /^<(?=[^<>\s]{1,500}>$)[^<>@\s]+@[^<>@\s]+>$/.test(id) ? id : undefined }
}

interface Props {
  token: string
  unsent: React.MutableRefObject<boolean>
  initial: Draft
  sending: SendingDomains
  visible: boolean
  onTitle: (title: string) => void
  changed: () => void
  close: (result?: Receipt) => void
}

function useComposer({ token, initial, unsent, onTitle, sending, changed, close }: Props) {
  const [draft, setDraft] = useState(initial)
  const { refresh } = sending
  const editor = useRef<HTMLDivElement>(null)
  const [bodyEdited, setBodyEdited] = useState(false)
  const [phase, setPhase] = useState<{ state: 'editing' | 'sending' } | { state: 'failed' | 'unknown'; error: string }>({ state: 'editing' })
  const busy = phase.state === 'sending'
  const uncertain = phase.state === 'unknown'
  const error = 'error' in phase ? phase.error : ''
  const finishing = useRef(false)
  const dirty = draft.sender !== initial.sender || draft.recipient !== initial.recipient ||
    draft.subject !== initial.subject || draft.body !== initial.body || bodyEdited

  useEffect(() => {
    unsent.current = dirty || busy
    return () => { unsent.current = false }
  }, [dirty, busy, unsent])

  useEffect(() => {
    onTitle(busy ? '发送中…' : uncertain ? '待确认' : draft.subject.trim() || '新邮件')
  }, [onTitle, busy, uncertain, draft.subject])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function edit(next: Draft) {
    setDraft(next)
    setPhase({ state: 'editing' })
  }

  function dismiss() {
    if (finishing.current) return
    if (!dirty || window.confirm('关闭后将丢失当前编辑内容，确定放弃吗？')) close()
  }

  async function send() {
    if (finishing.current || uncertain) return
    finishing.current = true
    setPhase({ state: 'sending' })
    try {
      const result = await sendMessage(token, bodyEdited ? { ...draft, html_body: serializeBody(editor.current!) } : draft)
      if (result.status === 'accepted') return close(result)
      changed()
      if (result.status === 'failed') {
        setPhase({ state: 'failed', error: receiptLabel(result) })
        setDraft(previous => ({ ...previous, id: crypto.randomUUID() }))
      } else {
        setPhase({ state: 'unknown', error: '发送结果待确认，请先核对已发送记录，避免重复发送。' })
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 429 ||
        ['INVALID_INPUT', 'INVALID_MESSAGE', 'SENDER_UNAVAILABLE', 'MIGRATION_REQUIRED'].includes(e.code))) {
        if (e.code === 'SENDER_UNAVAILABLE') refresh()
        setPhase({ state: 'failed', error: e.status === 429 ? '发送过于频繁，请稍后再试' : outboundError(e) })
      } else {
        setPhase({ state: 'unknown', error: outboundError(e) + '。请先核对已发送记录，避免重复发送。' })
        changed()
      }
    } finally {
      finishing.current = false
    }
  }

  function changeBody(body: string) {
    setBodyEdited(true)
    edit({ ...draft, body })
  }
  return { draft, editor, changeBody, edit, busy, uncertain, error, send, dismiss }
}

export function Composer(props: Props) {
  const { draft, editor, changeBody, edit, busy, uncertain, error, send, dismiss } = useComposer(props)
  const { domains, state, refresh } = props.sending
  const [prefix, domain = ''] = draft.sender.split('@')
  const [senderError, setSenderError] = useState('')
  const locked = Boolean(draft.reply_id || draft.replying)
  const valid = state === 'ready' && canSendFrom(draft.sender, domains)
  const missing = senderError || (!valid ? '请填写有效发件地址' : !mailbox.test(draft.recipient) ? '请填写有效收件地址'
    : !draft.subject.trim() ? '请填写主题' : !draft.body.trim() ? '请填写正文' : draft.body.length > 100000 ? '正文过长' : '')
  function changeSender(name: string, host: string) {
    const sender = host ? name + '@' + host.toLowerCase() : name
    if (sender.length > 500) return setSenderError('发件地址过长')
    setSenderError('')
    if (sender !== draft.sender) edit({ ...draft, sender })
  }
  const field = (key: 'recipient' | 'subject') => ({
    value: draft[key], required: true, maxLength: 500,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => edit({ ...draft, [key]: e.target.value }),
  })
  return <form className="composer" hidden={!props.visible} aria-label="写邮件" onSubmit={e => e.preventDefault()}>
      <fieldset disabled={busy || uncertain}>
        <div className="sender-line">
          <span>发件人</span>
          {locked ? <strong>{draft.sender}</strong> : <>
            <input aria-label="发件地址前缀" placeholder="邮箱前缀" autoComplete="off" required maxLength={500}
              value={prefix} onChange={e => {
                const value = e.target.value.trim()
                if (value.includes('@')) {
                  if (mailbox.test(value)) changeSender(value.split('@')[0], value.split('@')[1])
                  else setSenderError('请填写邮箱前缀，或粘贴完整邮箱地址')
                } else changeSender(value, domain)
              }} />
            <select aria-label="发信域名" value={domain} onChange={e => changeSender(prefix, e.target.value)}>
              <option disabled value="">选择域名</option>
              {domain && !domains.includes(domain) && <option disabled value={domain}>@{domain}</option>}
              {domains.map(d => <option key={d} value={d}>@{d}</option>)}
            </select>
          </>}
        </div>
        {state === 'ready' && domain && !domains.includes(domain) &&
          <div role="alert">{locked ? '原收件地址无法发信，不能回复。' : '该域名不可用，请重新选择。'}</div>}
        <label>收件人<input type="email" placeholder="name@example.com" {...field('recipient')} /></label>
        <label className="compose-subject">主题<input placeholder="邮件主题" {...field('subject')} /></label>
        <RichBody draft={draft} disabled={busy || uncertain} editor={editor} change={changeBody} />
      </fieldset>
      {error && <div role="alert">{error}</div>}
      <footer>
        <button className="btn btn-primary" type="button" disabled={Boolean(missing) || busy || uncertain}
          onClick={e => { if (!missing && e.currentTarget.form?.reportValidity()) void send() }}><Send size={15} />{busy ? '发送中…' : '发送'}</button>
        {state === 'error' ? <button type="button" className="btn btn-sm" onClick={refresh}>读取域名失败，重试</button>
          : <span>{state === 'loading' ? '正在读取域名…' : !domains.length ? '请先在发信设置中验证域名' : missing}</span>}
        <button className="btn btn-ghost discard" type="button" disabled={busy} onClick={dismiss}>
          <Trash2 size={15} />{uncertain ? '关闭' : '舍弃'}
        </button>
      </footer>
  </form>
}
