import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react'
import { getOpenApiSpec, type OpenApiDoc, type OpenApiOperation } from '../../api/analysis'
import { copyToClipboard } from '../../api/client'

interface DocsPageProps {
  token: string
  canAdmin: boolean
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

const METHODS = new Set(['get', 'post', 'put', 'delete', 'patch'])

export function DocsPage({ token, canAdmin, onNotify }: DocsPageProps) {
  const [mode, setMode] = useState<'public' | 'admin'>('public')
  const [spec, setSpec] = useState<OpenApiDoc | null>(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const loadSpec = useCallback(
    async (targetMode: 'public' | 'admin') => {
      setLoading(true)
      try {
        const data = await getOpenApiSpec(token, targetMode)
        setSpec(data)
      } catch (err) {
        onNotify(`文档加载失败: ${(err as Error).message}`, 'error')
      } finally {
        setLoading(false)
      }
    },
    [onNotify, token]
  )

  useEffect(() => {
    setExpanded({})
    void loadSpec(mode)
  }, [loadSpec, mode])

  const endpoints = useMemo(() => {
    const list: Array<{
      id: string
      method: string
      path: string
      op: OpenApiOperation
    }> = []
    for (const [routePath, pathItem] of Object.entries(spec?.paths || {})) {
      for (const [method, op] of Object.entries(pathItem || {})) {
        if (!METHODS.has(method.toLowerCase())) continue
        list.push({
          id: `${method.toUpperCase()} ${routePath}`,
          method: method.toUpperCase(),
          path: routePath,
          op,
        })
      }
    }
    return list
  }, [spec])

  const buildCurl = (method: string, routePath: string) => {
    const url = `${window.location.origin}${routePath}`
    const lines = [`curl -X ${method} "${url}"`, `  -H "Authorization: Bearer <API_KEY>"`]
    if (method === 'POST' || method === 'PUT') {
      lines.push(`  -H "Content-Type: application/json"`, `  -d '{}'`)
    }
    return lines.join(' \\\n')
  }

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <div>
            <h2>文档中心</h2>
            <p>{spec?.info?.description || '查看与复制 OpenAPI 3.1 接口契约。'}</p>
          </div>
          <div className="page-actions">
            <div className="segmented">
              <button
                type="button"
                className={mode === 'public' ? 'active' : ''}
                onClick={() => setMode('public')}
              >
                公开主链接口
              </button>
              {canAdmin && (
                <button
                  type="button"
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

        {loading ? (
          <div className="card">
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>正在加载 OpenAPI 规范…</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {endpoints.map(({ id, method, path, op }) => {
              const defaultOpen = mode === 'public'
              const isOpen = expanded[id] ?? defaultOpen
              const curl = buildCurl(method, path)
              return (
                <div key={id} className="endpoint-card">
                  <button
                    type="button"
                    className="endpoint-head"
                    onClick={() => setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultOpen) }))}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <span className={`method-badge method-${method.toLowerCase()}`}>{method}</span>
                      <span className="mono" style={{ fontSize: 13, fontWeight: 500 }}>{path}</span>
                      {op.summary && (
                        <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{op.summary}</span>
                      )}
                    </div>
                    {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>

                  {isOpen && (
                    <div className="endpoint-body">
                      {op.description && (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                          {op.description}
                        </p>
                      )}

                      {op.responses && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {Object.entries(op.responses).map(([code, res]) => (
                            <span key={code} className="chip chip-neutral">
                              <strong className="mono">{code}</strong>
                              <span>{res.description || ''}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      <div style={{ position: 'relative' }}>
                        <pre className="code-block">{curl}</pre>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ position: 'absolute', top: 8, right: 8 }}
                          onClick={async () => {
                            try {
                              await copyToClipboard(curl)
                              onNotify('cURL 示例已复制', 'success')
                            } catch {
                              onNotify('复制失败', 'error')
                            }
                          }}
                        >
                          <Copy size={12} />
                          <span>复制</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
