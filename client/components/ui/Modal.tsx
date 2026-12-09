import { useEffect, useId, useRef, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

let activeScrollLocks = 0
let savedBodyOverflow = ''

function lockBodyScroll() {
  if (typeof document === 'undefined') return
  if (activeScrollLocks === 0) {
    savedBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  activeScrollLocks += 1
}

function unlockBodyScroll() {
  if (typeof document === 'undefined') return
  activeScrollLocks = Math.max(0, activeScrollLocks - 1)
  if (activeScrollLocks === 0) {
    document.body.style.overflow = savedBodyOverflow
  }
}

export interface ModalProps {
  open: boolean
  title: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
  role?: 'dialog' | 'alertdialog'
  busy?: boolean
  closeOnBackdrop?: boolean
  closeOnEscape?: boolean
  hideCloseButton?: boolean
  onClose: () => void
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  footer?: ReactNode
  children: ReactNode
}

export function Modal({
  open,
  title,
  description,
  size = 'md',
  role = 'dialog',
  busy = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  hideCloseButton = false,
  onClose,
  onSubmit,
  footer,
  children,
}: ModalProps) {
  const titleId = useId()
  const descId = useId()
  const cardRef = useRef<HTMLDivElement | HTMLFormElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null

    lockBodyScroll()

    const rafId = window.requestAnimationFrame(() => {
      const container = cardRef.current
      if (!container) return
      if (container.contains(document.activeElement)) return
      const firstFocusable = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      if (firstFocusable) {
        firstFocusable.focus()
      } else {
        container.focus()
      }
    })

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!busy && closeOnEscape) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }

      if (event.key !== 'Tab') return
      const container = cardRef.current
      if (!container) return
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null)

      if (focusables.length === 0) {
        event.preventDefault()
        container.focus()
        return
      }

      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement

      if (event.shiftKey) {
        if (active === first || !container.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !container.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(rafId)
      document.removeEventListener('keydown', handleKeyDown)
      unlockBodyScroll()
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus()
      }
    }
  }, [busy, closeOnEscape, open])

  if (!open || typeof document === 'undefined') return null

  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (!busy && closeOnBackdrop) {
      onClose()
    }
  }

  const headerContent = (
    <div className="ui-modal-header">
      <div className="ui-modal-title-group">
        <h3 id={titleId} className="ui-modal-title">
          {title}
        </h3>
        {description && (
          <p id={descId} className="ui-modal-description">
            {description}
          </p>
        )}
      </div>
      {!hideCloseButton && (
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={onClose}
          disabled={busy}
          aria-label="关闭弹窗"
        >
          <X size={16} />
        </button>
      )}
    </div>
  )

  const innerContent = (
    <>
      {headerContent}
      <div className="ui-modal-body">{children}</div>
      {footer && <div className="ui-modal-footer">{footer}</div>}
    </>
  )

  const sharedCardProps = {
    className: `ui-modal-card ui-modal-${size}`,
    role,
    'aria-modal': true as const,
    'aria-labelledby': titleId,
    'aria-describedby': description ? descId : undefined,
    tabIndex: -1,
  }

  return createPortal(
    <div className="ui-modal-backdrop" onMouseDown={handleBackdropMouseDown}>
      {onSubmit ? (
        <form
          {...sharedCardProps}
          ref={(node) => {
            cardRef.current = node
          }}
          onSubmit={onSubmit}
        >
          {innerContent}
        </form>
      ) : (
        <div
          {...sharedCardProps}
          ref={(node) => {
            cardRef.current = node
          }}
        >
          {innerContent}
        </div>
      )}
    </div>,
    document.body
  )
}
