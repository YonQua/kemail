import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, RefreshCw, Sparkles } from 'lucide-react'
import { formatDateFull } from '../../api/client'
import {
  batchUpdateDomainPolicy,
  createMailbox,
  listManagedDomains,
  syncManagedDomains,
  updateDomainPolicy,
} from '../../api/domains'
import type { GeneratedMailbox, ManagedDomain } from '../../api/types'
import { CopyButton, TableRowsSkeleton } from '../../components/ui'

interface DomainsPageProps {
  token: string
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DomainsPage({ token, onOpenInboxForAddress, onNotify }: DomainsPageProps) {
  const [domains, setDomains] = useState<ManagedDomain[]>([])
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([])

  const [generating, setGenerating] = useState(false)
  const [generated, setGenerated] = useState<GeneratedMailbox | null>(null)

  const loadDomains = useCallback(async () => {
    setLoading(true)
    try {
      const data = await listManagedDomains(token)
      setDomains(data.domains || [])
    } catch (err) {
      onNotify(`域名池加载失败: ${(err as Error).message}`, 'error')
    } finally {
      setLoading(false)
    }
  }, [onNotify, token])

  useEffect(() => {
    void loadDomains()
  }, [loadDomains])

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
    setSyncing(true)
    try {
      const data = await syncManagedDomains(token)
      setDomains(data.domains || [])
      onNotify(`域名同步完成，共 ${data.synced_count || 0} 个 Zone`, 'success')
    } catch (err) {
      onNotify(`域名同步失败: ${(err as Error).message}`, 'error')
    } finally {
      setSyncing(false)
    }
  }

  const handleToggleSingle = async (domain: ManagedDomain) => {
    const next = domain.issuable_enabled ? 0 : 1
    try {
      const data = await updateDomainPolicy(token, domain.zone_id, {
        issuable_enabled: next,
        note: domain.note || '',
      })
      if (data.domain) {
        setDomains((prev) =>
          prev.map((item) => (item.zone_id === data.domain!.zone_id ? data.domain! : item))
        )
      }
    } catch (err) {
      onNotify(`更新失败: ${(err as Error).message}`, 'error')
    }
  }

  const handleBatchToggle = async (issuableEnabled: 0 | 1) => {
    if (!selectedZoneIds.length) return
    setBatchUpdating(true)
    try {
      await batchUpdateDomainPolicy(token, selectedZoneIds, issuableEnabled)
      onNotify(`已批量${issuableEnabled ? '启用' : '停用'} ${selectedZoneIds.length} 个域名`, 'success')
      setSelectedZoneIds([])
      await loadDomains()
    } catch (err) {
      onNotify(`批量更新失败: ${(err as Error).message}`, 'error')
    } finally {
      setBatchUpdating(false)
    }
  }

  const handleGenerateAddress = async () => {
    setGenerating(true)
    try {
      const data = await createMailbox(token)
      if (data.mailbox) {
        setGenerated(data.mailbox)
      }
    } catch (err) {
      onNotify(`生成地址失败: ${(err as Error).message}`, 'error')
    } finally {
      setGenerating(false)
    }
  }

  const selectedSet = new Set(selectedZoneIds)
  const allVisibleSelected =
    filteredDomains.length > 0 && filteredDomains.every((d) => selectedSet.has(d.zone_id))

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>域名池管理</h2>
            <p>管理 Cloudflare Zone 发放状态，并一键生成测试邮箱地址。</p>
          </div>
          <div className="page-actions">
            <button type="button" className="btn" onClick={() => void loadDomains()} disabled={loading}>
              <RefreshCw size={14} />
              <span>刷新</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleSync()} disabled={syncing}>
              <RefreshCw size={14} />
              <span>{syncing ? '同步中…' : '同步 Cloudflare 域名'}</span>
            </button>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title" style={{ marginBottom: 4 }}>快速发号</h3>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
                从当前已启用且处于 active 状态的域名池随机生成临时邮箱地址。
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void handleGenerateAddress()} disabled={generating}>
              <Sparkles size={14} />
              <span>{generating ? '生成中…' : '生成测试邮箱'}</span>
            </button>
          </div>

          {generated && (
            <div
              style={{
                marginTop: 14,
                padding: '12px 14px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-active)',
                border: '1px solid var(--accent-soft)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span className="mono" style={{ fontSize: 14.5, fontWeight: 600 }}>
                {generated.address}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <CopyButton
                  value={generated.address}
                  label="复制地址"
                  onCopied={() => onNotify('邮箱地址已复制', 'success')}
                  onError={() => onNotify('复制失败', 'error')}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onOpenInboxForAddress(generated.address)}
                >
                  <span>在收件箱查看</span>
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ width: 220 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索域名或 Zone ID…"
            />
            <div className="segmented">
              <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
                全部 ({domains.length})
              </button>
              <button type="button" className={filter === 'enabled' ? 'active' : ''} onClick={() => setFilter('enabled')}>
                已启用 ({domains.filter((d) => d.issuable_enabled).length})
              </button>
              <button type="button" className={filter === 'disabled' ? 'active' : ''} onClick={() => setFilter('disabled')}>
                未启用 ({domains.filter((d) => !d.issuable_enabled).length})
              </button>
            </div>
          </div>

          {selectedZoneIds.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="tabular" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                已选 {selectedZoneIds.length} 项
              </span>
              <button type="button" className="btn btn-primary btn-sm" disabled={batchUpdating} onClick={() => void handleBatchToggle(1)}>
                批量启用
              </button>
              <button type="button" className="btn btn-danger btn-sm" disabled={batchUpdating} onClick={() => void handleBatchToggle(0)}>
                批量停用
              </button>
            </div>
          )}
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={() => {
                      if (allVisibleSelected) {
                        setSelectedZoneIds([])
                      } else {
                        setSelectedZoneIds(filteredDomains.map((d) => d.zone_id))
                      }
                    }}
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
              {loading && filteredDomains.length === 0 ? (
                <TableRowsSkeleton rows={5} columns={6} />
              ) : filteredDomains.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                    暂无匹配的域名记录
                  </td>
                </tr>
              ) : (
                filteredDomains.map((domain) => (
                  <tr key={domain.zone_id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedSet.has(domain.zone_id)}
                        onChange={() =>
                          setSelectedZoneIds((prev) =>
                            prev.includes(domain.zone_id)
                              ? prev.filter((id) => id !== domain.zone_id)
                              : [...prev, domain.zone_id]
                          )
                        }
                        aria-label={`选择 ${domain.domain}`}
                      />
                    </td>
                    <td className="mono" style={{ fontWeight: 500 }}>{domain.domain}</td>
                    <td>
                      <span className={`chip ${domain.zone_status === 'active' ? 'chip-green' : 'chip-neutral'}`}>
                        {domain.zone_status || 'unknown'}
                      </span>
                    </td>
                    <td>
                      <span className={`chip ${domain.issuable_enabled ? 'chip-green' : 'chip-neutral'}`}>
                        {domain.issuable_enabled ? '已启用发放' : '未启用'}
                      </span>
                    </td>
                    <td className="tabular" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                      {domain.last_synced_at ? formatDateFull(domain.last_synced_at) : '未同步'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${domain.issuable_enabled ? 'btn-danger' : 'btn-primary'}`}
                        onClick={() => void handleToggleSingle(domain)}
                      >
                        {domain.issuable_enabled ? '停用发放' : '启用发放'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
