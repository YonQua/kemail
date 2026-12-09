import type { CSSProperties, ReactNode } from 'react'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  tone?: 'default' | 'error'
  compact?: boolean
  className?: string
  style?: CSSProperties
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  tone = 'default',
  compact = false,
  className = '',
  style,
}: EmptyStateProps) {
  return (
    <div
      className={`ui-empty-state ${tone === 'error' ? 'error' : ''} ${compact ? 'compact' : ''} ${className}`.trim()}
      role={tone === 'error' ? 'alert' : 'status'}
      style={style}
    >
      {icon && (
        <div className="ui-empty-icon" aria-hidden="true">
          {icon}
        </div>
      )}
      <p className="ui-empty-title">{title}</p>
      {description && <p className="ui-empty-description">{description}</p>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  )
}
