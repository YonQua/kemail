import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { copyToClipboard } from '../../api/client'

export interface CopyButtonProps {
  value: string
  label?: string
  copiedLabel?: string
  size?: 'sm' | 'md'
  variant?: 'default' | 'ghost' | 'primary'
  iconOnly?: boolean
  className?: string
  title?: string
  onCopied?: () => void
  onError?: (error: unknown) => void
}

export function CopyButton({
  value,
  label = '复制',
  copiedLabel = '已复制',
  size = 'sm',
  variant = 'default',
  iconOnly = false,
  className = '',
  title,
  onCopied,
  onError,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const handleCopy = async () => {
    if (!value) return
    try {
      await copyToClipboard(value)
      setCopied(true)
      onCopied?.()
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1800)
    } catch (error) {
      onError?.(error)
    }
  }

  const variantClass =
    variant === 'primary' ? 'btn-primary' : variant === 'ghost' ? 'btn-ghost' : ''
  const sizeClass = iconOnly ? 'btn-icon' : size === 'sm' ? 'btn-sm' : ''
  const iconSize = size === 'sm' ? 13 : 14
  const currentLabel = copied ? copiedLabel : label

  return (
    <button
      type="button"
      className={`btn ${variantClass} ${sizeClass} ${className}`.trim()}
      onClick={() => void handleCopy()}
      title={title || currentLabel}
      aria-label={currentLabel}
    >
      {copied ? <Check size={iconSize} aria-hidden="true" /> : <Copy size={iconSize} aria-hidden="true" />}
      {!iconOnly && <span>{currentLabel}</span>}
    </button>
  )
}
