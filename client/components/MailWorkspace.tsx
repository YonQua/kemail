import { ArrowLeft, ChevronDown, ChevronUp, Copy } from 'lucide-react'
import { copyToClipboard } from '../api/client'
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import type { ReadingPreferences } from '../Preferences'

export function MailWorkspace({ preferences, children }: { preferences: ReadingPreferences; children: ReactNode }) {
  return (
    <div className='inbox-workspace' data-density={preferences.density} data-lines={preferences.previewLines}>
      {children}
    </div>
  )
}

export function useMailScroll(active: string | number | null, enabled: boolean, load: () => void, busy = false) {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const loadMoreSentinelRef = useRef<HTMLButtonElement>(null)
  const keyboardNavRef = useRef(false)
  const latest = useRef(load)
  latest.current = () => {
    if (enabled && !busy) load()
  }
  useEffect(() => {
    if (keyboardNavRef.current && active) {
      const root = scrollContainerRef.current
      const item = root?.querySelector<HTMLElement>('.mail-card.active')
      if (root?.contains(document.activeElement)) item?.focus({ preventScroll: true })
      item?.scrollIntoView({ block: 'nearest' })
    }
    keyboardNavRef.current = false
  }, [active])
  useEffect(() => {
    const root = scrollContainerRef.current
    const sentinel = loadMoreSentinelRef.current
    if (!enabled || !root || !sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) latest.current()
    }, { root, rootMargin: '0px 0px 120px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [enabled])
  function navigate(event: KeyboardEvent, move: (direction: 1 | -1) => void) {
    if (
      !['ArrowDown', 'ArrowUp'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey ||
      event.shiftKey
    ) return
    if ((event.target as HTMLElement).closest('input, select, textarea, button, a, [contenteditable]')) return
    event.preventDefault()
    keyboardNavRef.current = true
    move(event.key === 'ArrowDown' ? 1 : -1)
  }
  return { scrollContainerRef, loadMoreSentinelRef, navigate, keyboardNavRef }
}

export function PaneTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className='pane-title-bar'>
      <h2 className='pane-title'>{title}</h2>
      {children}
    </div>
  )
}

export function ReaderBack({ close }: { close: () => void }) {
  return (
    <button type='button' className='btn btn-ghost btn-sm' onClick={close}>
      <ArrowLeft size={15} />返回
    </button>
  )
}

export function AddressCopy({ address, label, notify }: {
  address: string
  label: string
  notify: (message: string, tone?: 'success' | 'error') => void
}) {
  return (
    <button
      type='button'
      className='btn btn-ghost reader-icon-action'
      aria-label={'复制' + label}
      title={'复制' + label}
      onClick={() =>
        copyToClipboard(address).then(
          () => notify(label + '已复制', 'success'),
          () => notify('复制失败，请手动选择复制', 'error'),
        )}
    >
      <Copy size={13} />
    </button>
  )
}

export function MailItemBody({ address, time, subject, preview, children }: {
  address: string
  time: ReactNode
  subject: string
  preview?: string
  children?: ReactNode
}) {
  return (
    <div className='mail-card-body'>
      <div className='mail-card-top'>
        <span className='mail-sender' title={address}>{address}</span>
        {time}
      </div>
      <div className='mail-subject' title={subject}>{subject || '无主题'}</div>
      <div className='mail-preview'>{preview}</div>
      {children}
    </div>
  )
}

export function MailArrows({ previous, next, move }: {
  previous: boolean
  next: boolean
  move: (step: 1 | -1) => void
}) {
  return (
    <div className='mail-arrows'>
      <button className='btn btn-icon btn-ghost' aria-label='上一封' disabled={!previous} onClick={() => move(-1)}>
        <ChevronUp size={16} />
      </button>
      <button className='btn btn-icon btn-ghost' aria-label='下一封' disabled={!next} onClick={() => move(1)}>
        <ChevronDown size={16} />
      </button>
    </div>
  )
}
