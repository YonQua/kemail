import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { formatDateShort } from '../../api/client'
import {
  type Draft,
  listOutbound,
  outboundError,
  sentDomains,
  type SentPage,
  type SentQuery,
} from '../../api/outbound'
import { MailListSkeleton } from '../../components/ui'
import {
  MailArrows,
  MailItemBody,
  MailWorkspace,
  PaneTitle,
  ReaderBack,
  useMailScroll,
} from '../../components/MailWorkspace'
import { usePageRead } from '../../hooks/usePageRead'
import type { ReadingPreferences } from '../../Preferences'
import { DeliveryBadge, deliveryGroup, OutboxReader } from './OutboxReader'
import { OutboxToolbar } from './OutboxToolbar'
import './outbox.css'

interface Props {
  token: string
  visible: boolean
  preferences: ReadingPreferences
  version: number
  compose: (draft?: Draft) => void
  notify: (message: string, tone?: 'success' | 'error') => void
}

export function OutboxPage(props: Props) {
  const { token, version, visible, preferences, notify, compose } = props
  const [query, setQuery] = useState<SentQuery>({})
  const [page, setPage] = useState<SentPage>()
  const [domains, setDomains] = useState<string[]>([])
  const [pending, setPending] = useState<'first' | 'more' | null>('first')
  const [error, setError] = useState('')
  const retryCursor = useRef<string | null>(null)
  const [selected, select] = useState<string | null>(null)
  const advanceOnLoad = useRef(false)
  const [mobile, setMobile] = useState(false)
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 960px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 960px)')
    const resize = () => {
      setNarrow(media.matches)
      setMobile(false)
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const [fresh, setFresh] = useState(false)
  const [generation, setGeneration] = useState(0)
  const seen = useRef(version)
  const { begin } = usePageRead()
  const rows = page?.messages ?? []
  const index = rows.findIndex((row) => row.id === selected)
  const cursor = page?.next_cursor
  const scroll = useMailScroll(selected, Boolean(visible && cursor && !pending && !error && !mobile), () => {
    if (cursor) void load(cursor)
  })
  const root = scroll.scrollContainerRef

  const load = useCallback(async (after: string | null = null, advance = false) => {
    const signal = begin()
    advanceOnLoad.current = advance
    retryCursor.current = after
    setPending(after ? 'more' : 'first')
    setError('')
    try {
      const result = await listOutbound(token, query, after, signal)
      if (signal.aborted) return
      if (after) {
        if (advanceOnLoad.current && result.messages.length) {
          scroll.keyboardNavRef.current = true
          select(result.messages[0].id)
        }
        setPage((old) => {
          const items = new Map(old?.messages.map((row) => [row.id, row]))
          for (const row of result.messages) items.set(row.id, row)
          return { ...result, messages: [...items.values()] }
        })
      } else {
        setGeneration((n) => n + 1)
        setPage(result)
        setFresh(false)
        if (root.current) root.current.scrollTop = 0
        select(matchMedia('(min-width: 961px)').matches ? result.messages[0]?.id ?? null : null)
        setMobile(false)
      }
    } catch (e) {
      if (!signal.aborted) setError(outboundError(e))
    } finally {
      if (!signal.aborted) setPending(null)
    }
  }, [token, query, begin, root, scroll.keyboardNavRef])

  useEffect(() => {
    setPage(undefined)
    select(null)
    void load()
  }, [load])

  useEffect(() => {
    if (!visible) return
    if (version !== seen.current) {
      seen.current = version
      if (mobile || index > 0 || query.sort === 'asc' || root.current?.scrollTop) setFresh(true)
      else void load()
    }
  }, [visible, version, load, mobile, query.sort, root, index])

  useEffect(() => {
    const controller = new AbortController()
    sentDomains(token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setDomains(data.domains ?? [])
    }).catch(() => {
      if (!controller.signal.aborted) notify('历史发件域名加载失败')
    })
    return () => controller.abort()
  }, [token, notify, version])

  function closeMobile() {
    advanceOnLoad.current = false
    setMobile(false)
  }
  function open(id: string) {
    advanceOnLoad.current = false
    select(id)
    setMobile(narrow)
  }
  function move(step: number) {
    const row = rows[index + step]
    if (!row && step === 1 && cursor && !pending) void load(cursor, true)
    if (row) {
      scroll.keyboardNavRef.current = true
      open(row.id)
    }
  }
  useEffect(() => {
    if (!visible || !mobile) return
    const back = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMobile()
    }
    document.addEventListener('keydown', back)
    return () => document.removeEventListener('keydown', back)
  }, [visible, mobile])
  const update = useCallback((id: string, status: string) => {
    setPage((old) =>
      old && ({
        ...old,
        messages: old.messages.flatMap((row) => {
          if (row.id !== id) return [row]
          return query.status && deliveryGroup(status) !== query.status ? [] : [{ ...row, status }]
        }),
      })
    )
  }, [query.status])
  const arrows = <MailArrows previous={index > 0} next={!!rows[index + 1] || !!cursor && !pending} move={move} />
  return (
    <MailWorkspace preferences={preferences}>
      <section
        className='mail-list-pane'
        inert={mobile}
        aria-label='已发送列表'
        onKeyDown={(e) => scroll.navigate(e, move)}
      >
        <PaneTitle title='已发送' />
        <OutboxToolbar query={query} domains={domains} change={setQuery} />
        <div className='list-meta-bar'>
          已加载 {rows.length} 封
          <button className='btn btn-sm btn-ghost' disabled={!!pending} onClick={() => void load()}>
            <RefreshCw size={14} />
            {fresh ? '有新记录，刷新' : '刷新列表'}
          </button>
        </div>
        <div className='mail-list-scroll' ref={root}>
          {!page && pending && <MailListSkeleton />}
          {rows.map((row) => (
            <div
              key={row.id}
              className={'mail-card sent-item' + (selected === row.id ? ' active' : '')}
              role='button'
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  open(row.id)
                }
              }}
              onClick={() => open(row.id)}
            >
              <MailItemBody
                address={row.recipient}
                subject={row.subject}
                preview={row.preview}
                time={
                  <time className='mail-time' title={new Date(row.updated_at).toLocaleString()}>
                    {shortTime(row.updated_at)}
                  </time>
                }
              >
                <div className='delivery-meta'>
                  <DeliveryBadge status={row.status} />
                  <small>{row.sender.split('@')[1]}</small>
                </div>
              </MailItemBody>
            </div>
          ))}
          {error && (
            <p role='alert'>
              {error} <button className='btn' onClick={() => void load(retryCursor.current)}>重试</button>
            </p>
          )}
          {!pending && !error && !rows.length && !cursor && (
            <div className='sent-empty'>
              {Object.values(query).some(Boolean) ? '没有匹配的记录，请清空筛选' : (
                <>
                  暂无发送记录{' '}
                  <button
                    className='btn'
                    onClick={() => compose()}
                  >
                    写邮件
                  </button>
                </>
              )}
            </div>
          )}
          {cursor && !error && (
            <button
              ref={scroll.loadMoreSentinelRef}
              className='load-more-indicator'
              disabled={!!pending}
              onClick={() => void load(cursor)}
            >
              {pending ? '加载中…' : '加载更多邮件'}
            </button>
          )}
          {page && rows.length > 0 && !cursor && <div className='load-more-indicator done'>已加载全部邮件</div>}
        </div>
      </section>
      <section
        className={'reader-pane' + (mobile ? ' mobile-open' : '')}
        inert={narrow && !mobile}
        aria-label='发送详情'
      >
        <PaneTitle title='邮件详情'>
          <div>{arrows}</div>
        </PaneTitle>
        <div className='reader-mobile-bar'>
          <ReaderBack close={closeMobile} />
          <div>{arrows}</div>
        </div>
        {selected
          ? (
            <OutboxReader
              key={generation + '-' + selected}
              {...props}
              visible={visible && (!narrow || mobile)}
              id={selected}
              update={update}
              outside={index < 0}
            />
          )
          : <div className='sent-empty'>选择邮件查看详情</div>}
      </section>
    </MailWorkspace>
  )
}

function shortTime(value: string) {
  const date = new Date(value)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return date.toTimeString().slice(0, 5)
  now.setDate(now.getDate() - 1)
  return date.toDateString() === now.toDateString() ? '昨天' : formatDateShort(value).split(' ')[0]
}
