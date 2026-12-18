import type { PageCache } from '../../pageCache'
import { usePageRead } from '../../hooks/usePageRead'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { getOpenApiSpec } from '../../api/analysis'
import { EmptyState, Skeleton } from '../../components/ui'
import { EndpointCard, renderInlineCode } from './EndpointCard'
import { extractEndpoints } from './openapi-utils'

interface DocsPageProps {
  cache: PageCache['docs']
  token: string
  canAdmin: boolean
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DocsPage({ cache, token, canAdmin, onNotify }: DocsPageProps) {
  const [mode, setMode] = useState(cache.mode)
  const { begin: beginRead } = usePageRead(mode)
  const [spec, setSpec] = useState(cache.specs[mode] ?? null)
  const [loading, setLoading] = useState(!spec)
  const [loadError, setLoadError] = useState('')
  const [expanded, setExpanded] = useState(cache.expanded[mode])

  function selectMode(next: 'public' | 'admin') {
    if (mode === next) return
    cache.mode = next
    setMode(next)
    setExpanded(cache.expanded[next])
    setSpec(cache.specs[next] ?? null)
    setLoading(!cache.specs[next])
    setLoadError('')
  }

  const loadSpec = useCallback(
    async (targetMode: 'public' | 'admin') => {
      const signal = beginRead()
      setLoading(true)
      setLoadError('')
      setSpec(null)
      try {
        const data = await getOpenApiSpec(token, targetMode, signal)
        if (signal.aborted) return
        if (!data.paths) throw new Error('文档内容不完整')
        cache.specs[targetMode] = data
        setSpec(data)
      } catch (err) {
        if (signal.aborted) return
        const msg = (err as Error).message || '加载失败'
        setLoadError(msg)
        onNotify(`文档加载失败: ${msg}`, 'error')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [beginRead, cache, onNotify, token]
  )

  useEffect(() => {
    if (!cache.specs[mode]) void loadSpec(mode)
  }, [cache, loadSpec, mode])

  const endpoints = useMemo(() => extractEndpoints(spec), [spec])
  const defaultOpen = mode === 'public'

  const handleToggleEndpoint = useCallback(
    (id: string) => {
      const next = { ...expanded, [id]: !(expanded[id] ?? defaultOpen) }
      cache.expanded[mode] = next
      setExpanded(next)
    },
    [cache, defaultOpen, expanded, mode]
  )

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>接口文档</h2>
            <p>
              {renderInlineCode(
                spec?.info?.description || '查看与复制 OpenAPI 3.1 接口契约。'
              )}
            </p>
          </div>
          <div className="page-actions">
            <div className="segmented" role="tablist" aria-label="接口文档视图">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'public'}
                className={mode === 'public' ? 'active' : ''}
                onClick={() => selectMode('public')}
              >
                公开主链接口
              </button>
              {canAdmin && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'admin'}
                  className={mode === 'admin' ? 'active' : ''}
                  onClick={() => selectMode('admin')}
                >
                  内部完整接口
                </button>
              )}
            </div>
            <a
              href="/openapi.json"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} />
              <span>/openapi.json</span>
            </a>
          </div>
        </div>

        <div className="card docs-meta-card">
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {renderInlineCode(
              '所有接口统一使用 `Authorization: Bearer <TOKEN>` 鉴权。下方 cURL 示例使用 `${KEMAIL_API_KEY}` 环境变量占位，请在终端注入后再执行。'
            )}
          </p>
        </div>

        {loading ? (
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton height={22} width="40%" />
            <Skeleton height={84} />
            <Skeleton height={84} />
          </div>
        ) : loadError ? (
          <div className="card">
            <EmptyState
              compact
              tone="error"
              title="接口文档加载失败"
              description={loadError}
              action={
                <button type="button" className="btn btn-sm" onClick={() => void loadSpec(mode)}>
                  <RefreshCw size={13} />
                  <span>重新加载</span>
                </button>
              }
            />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {endpoints.map(({ id, method, path, op }) => {
              const isOpen = expanded[id] ?? defaultOpen
              return (
                <EndpointCard
                  key={id}
                  id={id}
                  method={method}
                  path={path}
                  op={op}
                  spec={spec}
                  isOpen={isOpen}
                  onToggle={handleToggleEndpoint}
                  onNotify={onNotify}
                />
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
