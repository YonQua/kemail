import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { getOpenApiSpec, type OpenApiDoc } from '../../api/analysis'
import { EmptyState, Skeleton } from '../../components/ui'
import { EndpointCard, renderInlineCode } from './EndpointCard'
import { extractEndpoints } from './openapi-utils'

interface DocsPageProps {
  token: string
  canAdmin: boolean
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DocsPage({ token, canAdmin, onNotify }: DocsPageProps) {
  const [mode, setMode] = useState<'public' | 'admin'>('public')
  const [spec, setSpec] = useState<OpenApiDoc | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const requestIdRef = useRef(0)

  const loadSpec = useCallback(
    async (targetMode: 'public' | 'admin') => {
      const reqId = ++requestIdRef.current
      setLoading(true)
      setLoadError('')
      setSpec(null)
      try {
        const data = await getOpenApiSpec(token, targetMode)
        if (reqId !== requestIdRef.current) return
        setSpec(data)
      } catch (err) {
        if (reqId !== requestIdRef.current) return
        const msg = (err as Error).message || '加载失败'
        setLoadError(msg)
        onNotify(`文档加载失败: ${msg}`, 'error')
      } finally {
        if (reqId === requestIdRef.current) setLoading(false)
      }
    },
    [onNotify, token]
  )

  useEffect(() => {
    setExpanded({})
    void loadSpec(mode)
  }, [loadSpec, mode])

  const endpoints = useMemo(() => extractEndpoints(spec), [spec])
  const defaultOpen = mode === 'public'

  const handleToggleEndpoint = useCallback(
    (id: string) => {
      setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultOpen) }))
    },
    [defaultOpen]
  )

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>文档中心</h2>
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
                onClick={() => setMode('public')}
              >
                公开主链接口
              </button>
              {canAdmin && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'admin'}
                  className={mode === 'admin' ? 'active' : ''}
                  onClick={() => setMode('admin')}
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
