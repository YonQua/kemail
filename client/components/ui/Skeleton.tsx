import type { CSSProperties } from 'react'

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  circle?: boolean
  className?: string
  style?: CSSProperties
}

export function Skeleton({
  width = '100%',
  height = 14,
  circle = false,
  className = '',
  style,
}: SkeletonProps) {
  return (
    <span
      className={`ui-skeleton ${circle ? 'ui-skeleton-circle' : ''} ${className}`.trim()}
      style={{ width, height, ...style }}
      aria-hidden="true"
    />
  )
}

export function MailListSkeleton({ count = 7 }: { count?: number }) {
  return (
    <div className="ui-skeleton-list" role="status" aria-busy="true" aria-label="正在加载邮件列表">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="ui-skeleton-mail-item">
          <Skeleton width={16} height={16} style={{ marginTop: 2 }} />
          <div className="ui-skeleton-mail-body">
            <div className="ui-skeleton-row-between">
              <Skeleton width="46%" height={14} />
              <Skeleton width={42} height={12} />
            </div>
            <Skeleton width="78%" height={13} />
            <Skeleton width="62%" height={12} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function MailReaderSkeleton() {
  return (
    <div className="ui-skeleton-reader" role="status" aria-busy="true" aria-label="正在加载邮件正文">
      <Skeleton width="58%" height={22} />
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Skeleton width={32} height={32} circle />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
          <Skeleton width="32%" height={13} />
          <Skeleton width="44%" height={12} />
        </div>
      </div>
      <Skeleton width="100%" height={1} />
      <Skeleton width="92%" height={14} />
      <Skeleton width="86%" height={14} />
      <Skeleton width="74%" height={14} />
      <Skeleton width="96%" height={160} style={{ marginTop: 8 }} />
    </div>
  )
}

export function TableRowsSkeleton({ rows = 5, columns = 6 }: { rows?: number; columns?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, rowIdx) => (
        <tr key={rowIdx} aria-busy="true">
          {Array.from({ length: columns }, (_, colIdx) => (
            <td key={colIdx}>
              <Skeleton
                width={colIdx === 0 ? 16 : colIdx === columns - 1 ? 72 : '75%'}
                height={14}
                style={colIdx === columns - 1 ? { marginLeft: 'auto' } : undefined}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function PageSkeleton() {
  return (
    <div className="ui-skeleton-page" role="status" aria-busy="true" aria-label="正在加载页面">
      <div className="ui-skeleton-row-between">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '40%' }}>
          <Skeleton width="55%" height={24} />
          <Skeleton width="85%" height={13} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={88} height={34} />
          <Skeleton width={116} height={34} />
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <Skeleton height={92} />
        <Skeleton height={92} />
        <Skeleton height={92} />
        <Skeleton height={92} />
      </div>
      <Skeleton height={260} />
    </div>
  )
}
