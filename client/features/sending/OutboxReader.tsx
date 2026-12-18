import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { formatDateFull } from '../../api/client'
import { checkDelivery, getOutbound, outboundError, receiptLabel, type Message, type Draft } from '../../api/outbound'
import { AddressCopy } from '../../components/MailWorkspace'
import type { ReadingPreferences } from '../../Preferences'
import { MessageBody } from './RichBody'
import { forwardDraft } from './Composer'
import groups from '../../../shared/delivery-groups.json'

export function deliveryGroup(status: string) {
  for (const kind of ['delivered', 'failed', 'pending'] as const) {
    if (groups[kind].includes(status)) return kind
  }
  return 'unknown'
}

export function DeliveryBadge({ status }: { status: string }) {
  const kind = deliveryGroup(status)
  return (
    <span className={status === 'delivery_delayed' ? 'unknown' : kind}>
      {{ delivered: '✓', failed: '⊗', pending: '◷', unknown: '?' }[kind]} {receiptLabel({ status })}
    </span>
  )
}

type ReaderProps = {
  token: string
  visible: boolean
  preferences: ReadingPreferences
  compose: (draft?: Draft) => void
  notify: (message: string, tone?: 'success' | 'error') => void
} & { id: string; outside: boolean; update: (id: string, status: string) => void }

export function OutboxReader(props: ReaderProps) {
  const { token, id, update } = props
  const [message, setMessage] = useState<Message>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getOutbound(token, id, controller.signal).then(({ message }) => {
      if (controller.signal.aborted) return
      setMessage(message)
      update(id, message.status)
    }).catch((e) => {
      if (!controller.signal.aborted) setError(outboundError(e))
    })
    return () => controller.abort()
  }, [token, id, update, retry])
  if (error) {
    return (
      <div role='alert'>
        {error}
        <button
          className='btn'
          onClick={() => {
            setError('')
            setRetry((n) => n + 1)
          }}
        >
          重试
        </button>
      </div>
    )
  }
  return message ? <DeliveryDetail {...props} message={message} /> : <div className='sent-empty'>正在加载正文…</div>
}

function DeliveryDetail(
  { message, visible, token, preferences, update, notify, compose, outside }: ReaderProps & { message: Message },
) {
  const [plain, setPlain] = useState(preferences.preferText)
  const [status, setStatus] = useState(message.status)
  const [checking, setChecking] = useState(() =>
    Boolean(message.provider_id && ['accepted', 'sent', 'delivery_delayed'].includes(message.status))
  )
  const [error, setError] = useState('')

  useEffect(() => {
    if (!checking || !visible) return
    const controller = new AbortController()
    setError('')
    checkDelivery(token, message, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setStatus(result.status)
      update(message.id, result.status)
    }).catch(() => {
      if (!controller.signal.aborted) setError('未能获取最新投递状态，保留上次结果。')
    }).finally(() => {
      if (!controller.signal.aborted) {
        setChecking(false)
      }
    })
    return () => controller.abort()
  }, [token, message, checking, update, visible])

  const guidance: Record<string, string> = {
    delivered: '收件服务器已接收，无法确认是否进入收件箱。',
    accepted: 'Resend 已受理，正在等待投递结果。',
    sent: '邮件已发出，等待收件服务器确认。',
    delivery_delayed: '投递延迟，请稍后刷新，避免重复发送。',
    bounced: '收件服务器退回了邮件，请检查收件地址。',
    suppressed: '服务商已阻止投递，请检查抑制列表。',
    complained: '收件人已投诉，请停止向该地址发送邮件。',
    unknown: '请在 Resend 核对发送记录，避免重复发送。',
    sending: '尚未确认发送结果，请勿重复发送。',
  }
  return (
    <article className='outbound-detail'>
      <header className="reader-header mobile-expanded">
        <h2 className="reader-subject">{message.subject || '无主题'}</h2>
        <div className="reader-meta-grid">
          {[message.sender, message.recipient].map((address, i) => {
            const label = i ? '收件人' : '发件人'
            return (
              <div key={label} className="reader-meta-item">
                <span className="reader-meta-label">{label}：</span>
                <span className="reader-address-value" title={address}>{address}</span>
                <AddressCopy address={address} label={label} notify={notify} />
              </div>
            )
          })}
          <time className="reader-time tabular" dateTime={message.updated_at}>
            <span className="reader-meta-label">记录时间：</span>{formatDateFull(message.updated_at)}
          </time>
          <div className="reader-message-id delivery-meta" role="status" title={guidance[status]}>
            <DeliveryBadge status={status} />
          </div>
        </div>
        {outside && <p>此邮件已不符合当前筛选条件。</p>}
        {status !== 'delivered' && guidance[status] && <p>{guidance[status]}</p>}
        {message.failure && <p role="alert">{receiptLabel({ status, failure: message.failure })}</p>}
        {error && <p role="alert">{error}</p>}
      </header>
      <div className="reader-action-bar">
        <div className="reader-action-left">
          <div className="reader-view-tabs" role="group" aria-label="正文格式">
            {message.html_body && (
              <button className={!plain ? 'active' : ''} aria-pressed={!plain} onClick={() => setPlain(false)}>富文本</button>
            )}
            <button className={plain || !message.html_body ? 'active' : ''} aria-pressed={plain || !message.html_body}
              onClick={() => setPlain(true)}>纯文本</button>
          </div>
          <div className="reader-mail-actions">
            <button onClick={() => compose(forwardDraft(message.sender, message.subject, message.body))}>转发</button>
          </div>
        </div>
        {message.provider_id && (
          <button className="btn btn-sm btn-ghost" disabled={checking} onClick={() => setChecking(true)}>
            <RefreshCw size={14} className={checking ? 'ui-spin' : undefined} />
            {checking ? '查询中…' : '刷新投递状态'}
          </button>
        )}
      </div>
      {plain ? <div className='mail-prose'>{message.body}</div> : <MessageBody message={message} />}
    </article>
  )
}
