import type { PageCache } from '../../pageCache'
import { usePageRead, usePageReload } from '../../hooks/usePageRead'
import { useCallback, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  batchUpdateDomainPolicy,
  createMailbox,
  listManagedDomains,
  syncManagedDomains,
  updateDomainPolicy,
} from '../../api/domains'
import type { GeneratedMailbox, ManagedDomain } from '../../api/types'
import { SearchInput } from '../../components/ui'
import { DomainListView } from './DomainListView'
import { QuickIssueCard } from './QuickIssueCard'

interface DomainsPageProps {
  domainsChanged: () => void
  cache: PageCache['domains']
  token: string
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

function summarizeDomainSyncDiff(
  prevList: ManagedDomain[],
  nextList: ManagedDomain[]
): string {
  const prevById = new Map(prevList.map((d) => [d.zone_id, d]))
  const validIds = new Set(nextList.map((d) => d.zone_id))
  let added = 0
  let statusChanged = 0
  for (const item of nextList) {
    const prev = prevById.get(item.zone_id)
    if (!prev) added += 1
    else if (prev.zone_status !== item.zone_status) statusChanged += 1
  }
  const removed = [...prevById.keys()].filter((id) => !validIds.has(id)).length
  const parts: string[] = []
  if (added > 0) parts.push(`新增 ${added} 个`)
  if (removed > 0) parts.push(`移除 ${removed} 个`)
  if (statusChanged > 0) parts.push(`状态变更 ${statusChanged} 个`)
  return parts.length > 0 ? `（${parts.join('，')}）` : '（无新增或状态变化）'
}

export function DomainsPage({ domainsChanged, cache, token, onOpenInboxForAddress, onNotify }: DomainsPageProps) {
  const { begin: beginRead } = usePageRead()
  const [domains, setDomains] = useState<ManagedDomain[]>(cache.rows ?? [])
  const [loading, setLoading] = useState(true)
  const [verified, setVerified] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const readOnly = !verified || loading || syncing
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([])
  const [togglingZoneIds, setTogglingZoneIds] = useState<Set<string>>(() => new Set())
  const writing = syncing || batchUpdating || togglingZoneIds.size > 0

  const [generating, setGenerating] = useState(false)
  const [generated, setGenerated] = useState<GeneratedMailbox | null>(null)

  const applyDomains = useCallback((rows?: ManagedDomain[]) => {
    if (!Array.isArray(rows)) throw new Error('缺少域名列表')
    cache.rows = rows
    setVerified(true)
    setDomains(rows)
    const validIds = new Set(rows.map(d => d.zone_id))
    setSelectedZoneIds(prev => prev.filter(id => validIds.has(id)))
    return rows
  }, [cache])

  const loadDomains = useCallback(async () => {
    const signal = beginRead()
    if (signal.aborted) return
    setLoading(true)
    try {
      const data = await listManagedDomains(token, signal)
      if (signal.aborted) return
      applyDomains(data.domains)
    } catch (err) {
      if (signal.aborted) return
      setVerified(false)
      onNotify(`域名池加载失败: ${(err as Error).message}`, 'error')
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [applyDomains, beginRead, onNotify, token])

  const invalidate = usePageReload(cache.events, loadDomains)

  function invalidateDomains() {
    delete cache.rows
    invalidate()
  }

  const enabledCount = useMemo(
    () => domains.filter((d) => Boolean(d.issuable_enabled)).length,
    [domains]
  )
  const issuableActiveCount = useMemo(
    () => domains.filter((d) => Boolean(d.issuable_enabled) && d.zone_status === 'active').length,
    [domains]
  )
  const disabledCount = domains.length - enabledCount

  const filteredDomains = useMemo(() => {
    const q = search.trim().toLowerCase()
    return domains.filter((d) => {
      if (filter === 'enabled' && !d.issuable_enabled) return false
      if (filter === 'disabled' && d.issuable_enabled) return false
      if (q && !d.domain.toLowerCase().includes(q) && !d.zone_id.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [domains, filter, search])

  const handleSync = async () => {
    const snapshot = domains
    setSyncing(true)
    try {
      const data = await syncManagedDomains(token)
      domainsChanged()
      invalidateDomains()
      const rows = data.domains ?? []
      const diffSuffix = summarizeDomainSyncDiff(snapshot, rows)
      onNotify(
        `域名同步完成，共 ${data.synced_count ?? rows.length} 个 Zone${diffSuffix}`,
        'success'
      )
    } catch (err) {
      onNotify(`域名同步失败: ${(err as Error).message}`, 'error')
    } finally {
      setSyncing(false)
    }
  }

  const handleToggleSingle = async (domain: ManagedDomain) => {
    if (togglingZoneIds.has(domain.zone_id)) return
    const next = domain.issuable_enabled ? 0 : 1
    setTogglingZoneIds((prev) => new Set(prev).add(domain.zone_id))
    try {
      await updateDomainPolicy(token, domain.zone_id, {
        issuable_enabled: next,
        note: domain.note || '',
      })
      invalidateDomains()
      onNotify(`${domain.domain} 已${next ? '启用发放' : '停用发放'}`, 'success')
    } catch (err) {
      onNotify(`更新失败: ${(err as Error).message}`, 'error')
    } finally {
      setTogglingZoneIds((prev) => {
        const nextSet = new Set(prev)
        nextSet.delete(domain.zone_id)
        return nextSet
      })
    }
  }

  const handleBatchToggle = async (issuableEnabled: 0 | 1) => {
    if (!selectedZoneIds.length) return
    setBatchUpdating(true)
    try {
      await batchUpdateDomainPolicy(token, selectedZoneIds, issuableEnabled)
      invalidateDomains()
      onNotify(
        `已批量${issuableEnabled ? '启用' : '停用'} ${selectedZoneIds.length} 个域名的发放策略`,
        'success'
      )
      setSelectedZoneIds([])
    } catch (err) {
      onNotify(`批量更新失败: ${(err as Error).message}`, 'error')
    } finally {
      setBatchUpdating(false)
    }
  }

  const handleGenerateAddress = async () => {
    setGenerated(null)
    setGenerating(true)
    try {
      const data = await createMailbox(token)
      if (!data.mailbox?.address) throw new Error('未返回邮箱地址')
      setGenerated(data.mailbox)
      onNotify('测试邮箱已生成', 'success')
    } catch (err) {
      onNotify(`生成地址失败: ${(err as Error).message}`, 'error')
    } finally {
      setGenerating(false)
    }
  }

  const selectedSet = useMemo(() => new Set(selectedZoneIds), [selectedZoneIds])
  const allVisibleSelected =
    filteredDomains.length > 0 && filteredDomains.every((d) => selectedSet.has(d.zone_id))

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>域名管理</h2>
            <p>每小时更新 Cloudflare 返回的 Zone 状态。手动同步会停用列表中缺失的域名。</p>
          </div>
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void loadDomains()}
              disabled={loading || writing}
            >
              <RefreshCw size={14} className={loading ? 'ui-spin' : undefined} />
              <span>{loading ? '刷新中…' : '刷新'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleSync()}
              disabled={writing || loading}
            >
              <RefreshCw size={14} className={syncing ? 'ui-spin' : undefined} />
              <span>{syncing ? '同步中…' : '同步 Cloudflare 域名'}</span>
            </button>
          </div>
        </div>

        {!verified && !loading && <div role="alert">域名列表未能更新，请刷新后重试。</div>}
        <QuickIssueCard
          enabledCount={readOnly ? 0 : issuableActiveCount}
          generating={generating}
          generated={generated}
          onGenerate={() => void handleGenerateAddress()}
          onOpenInboxForAddress={onOpenInboxForAddress}
          onNotify={onNotify}
        />

        <div className="domains-toolbar">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索域名或 Zone ID…"
          />
          <div className="segmented" role="tablist" aria-label="域名发放状态筛选">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className={filter === 'all' ? 'active' : ''}
              onClick={() => setFilter('all')}
            >
              全部 ({domains.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'enabled'}
              className={filter === 'enabled' ? 'active' : ''}
              onClick={() => setFilter('enabled')}
            >
              已启用 ({enabledCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'disabled'}
              className={filter === 'disabled' ? 'active' : ''}
              onClick={() => setFilter('disabled')}
            >
              已停用 ({disabledCount})
            </button>
          </div>
        </div>

        {selectedZoneIds.length > 0 && (
          <div className="domains-batch-bar">
            <span className="tabular" style={{ fontSize: 13, fontWeight: 500 }}>
              已选择 {selectedZoneIds.length} 个域名
            </span>
            <div className="domains-batch-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={readOnly || writing}
                onClick={() => void handleBatchToggle(1)}
              >
                {batchUpdating ? '更新中…' : '批量启用发放'}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={readOnly || writing}
                onClick={() => void handleBatchToggle(0)}
              >
                {batchUpdating ? '更新中…' : '批量停用发放'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={readOnly || writing}
                onClick={() => setSelectedZoneIds([])}
              >
                取消选择
              </button>
            </div>
          </div>
        )}

        <DomainListView
          domains={filteredDomains}
          loading={loading}
          hasActiveFilter={search.trim() !== '' || filter !== 'all'}
          selectedSet={selectedSet}
          allVisibleSelected={allVisibleSelected}
          togglingZoneIds={togglingZoneIds}
          batchUpdating={readOnly || batchUpdating}
          onToggleSelectAll={() =>
            setSelectedZoneIds(allVisibleSelected ? [] : filteredDomains.map((d) => d.zone_id))
          }
          onToggleSelectOne={(zoneId) =>
            setSelectedZoneIds((prev) =>
              prev.includes(zoneId) ? prev.filter((id) => id !== zoneId) : [...prev, zoneId]
            )
          }
          onToggleSingle={(domain) => void handleToggleSingle(domain)}
          onClearFilters={() => {
            setSearch('')
            setFilter('all')
          }}
        />
      </div>
    </div>
  )
}
