import { formatDateFull, formatDateShort } from '../../api/client'
import type { ManagedDomain } from '../../api/types'
import { TableRowsSkeleton } from '../../components/ui'

interface DomainListViewProps {
  domains: ManagedDomain[]
  loading: boolean
  hasActiveFilter: boolean
  selectedSet: Set<string>
  allVisibleSelected: boolean
  togglingZoneIds: Set<string>
  batchUpdating: boolean
  onToggleSelectAll: () => void
  onToggleSelectOne: (zoneId: string) => void
  onToggleSingle: (domain: ManagedDomain) => void
  onClearFilters: () => void
}

function getZoneStatusMeta(status?: string): { cls: string; label: string } {
  if (status === 'active') return { cls: 'zone-active', label: 'active' }
  if (status === 'missing') return { cls: 'zone-missing', label: '已下线 (missing)' }
  return { cls: 'zone-warn', label: status || 'unknown' }
}

export function DomainListView({
  domains,
  loading,
  hasActiveFilter,
  selectedSet,
  allVisibleSelected,
  togglingZoneIds,
  batchUpdating,
  onToggleSelectAll,
  onToggleSelectOne,
  onToggleSingle,
  onClearFilters,
}: DomainListViewProps) {
  const renderEmpty = () =>
    hasActiveFilter ? (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          justifyContent: 'center',
        }}
      >
        <span>暂无匹配的域名记录</span>
        <button type="button" className="btn btn-sm" onClick={onClearFilters}>
          清空筛选
        </button>
      </span>
    ) : (
      '暂无域名记录，请点击「同步 Cloudflare 域名」拉取'
    )

  return (
    <>
      <div className="table-wrap domains-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={onToggleSelectAll}
                  aria-label="全选可见域名"
                />
              </th>
              <th>域名</th>
              <th>Zone 状态</th>
              <th>发放策略</th>
              <th>最近同步</th>
              <th style={{ textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && domains.length === 0 ? (
              <TableRowsSkeleton rows={5} columns={6} />
            ) : domains.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                  {renderEmpty()}
                </td>
              </tr>
            ) : (
              domains.map((domain) => {
                const zoneMeta = getZoneStatusMeta(domain.zone_status)
                return (
                <tr key={domain.zone_id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedSet.has(domain.zone_id)}
                      onChange={() => onToggleSelectOne(domain.zone_id)}
                      aria-label={`选择 ${domain.domain}`}
                    />
                  </td>
                  <td className="mono" style={{ fontWeight: 500 }}>
                    <div>{domain.domain}</div>
                    {domain.sync_error && (
                      <div className="domain-sync-error">{domain.sync_error}</div>
                    )}
                  </td>
                  <td>
                    <span className={`zone-status-badge ${zoneMeta.cls}`}>
                      <span className="zone-status-dot" aria-hidden="true" />
                      <span>{zoneMeta.label}</span>
                    </span>
                  </td>
                  <td>
                    <span className={`chip ${domain.issuable_enabled ? 'chip-green' : 'chip-neutral'}`}>
                      {domain.issuable_enabled ? '已启用发放' : '已停用发放'}
                    </span>
                  </td>
                  <td className="tabular" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    {domain.last_synced_at ? formatDateFull(domain.last_synced_at) : '未同步'}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${domain.issuable_enabled ? 'btn-danger' : 'btn-primary'}`}
                      disabled={togglingZoneIds.has(domain.zone_id) || batchUpdating}
                      onClick={() => onToggleSingle(domain)}
                    >
                      {togglingZoneIds.has(domain.zone_id)
                        ? '更新中…'
                        : domain.issuable_enabled
                          ? '停用发放'
                          : '启用发放'}
                    </button>
                  </td>
                </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="domains-cards">
        {domains.length > 0 && (
          <label className="domains-mobile-select-all">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={onToggleSelectAll}
            />
            <span>全选当前列表 ({domains.length})</span>
          </label>
        )}

        {loading && domains.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
            加载域名池中…
          </div>
        ) : domains.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
            {renderEmpty()}
          </div>
        ) : (
          domains.map((domain) => {
            const isSelected = selectedSet.has(domain.zone_id)
            const isToggling = togglingZoneIds.has(domain.zone_id)
            const zoneMeta = getZoneStatusMeta(domain.zone_status)
            return (
              <div
                key={domain.zone_id}
                className={`domain-card ${isSelected ? 'selected' : ''}`}
              >
                <div className="domain-card-top">
                  <label className="domain-card-check">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleSelectOne(domain.zone_id)}
                      aria-label={`选择 ${domain.domain}`}
                    />
                    <span className="mono domain-card-name">{domain.domain}</span>
                  </label>
                  <button
                    type="button"
                    className={`btn btn-sm ${domain.issuable_enabled ? 'btn-danger' : 'btn-primary'}`}
                    disabled={isToggling || batchUpdating}
                    onClick={() => onToggleSingle(domain)}
                  >
                    {isToggling
                      ? '更新中…'
                      : domain.issuable_enabled
                        ? '停用发放'
                        : '启用发放'}
                  </button>
                </div>

                {domain.sync_error && (
                  <div className="domain-sync-error">{domain.sync_error}</div>
                )}

                <div className="domain-card-meta">
                  <span className={`chip ${domain.issuable_enabled ? 'chip-green' : 'chip-neutral'}`}>
                    {domain.issuable_enabled ? '已启用发放' : '已停用发放'}
                  </span>
                  <span className={`zone-status-badge ${zoneMeta.cls}`}>
                    <span className="zone-status-dot" aria-hidden="true" />
                    <span>Zone: {zoneMeta.label}</span>
                  </span>
                  <span className="domain-card-sync tabular">
                    同步：{domain.last_synced_at ? formatDateShort(domain.last_synced_at) : '未同步'}
                  </span>
                </div>
              </div>
            )
          })
        )}
      </div>
    </>
  )
}
