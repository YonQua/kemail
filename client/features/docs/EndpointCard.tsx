import { Fragment, memo, useMemo } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { OpenApiDoc, OpenApiOperation } from '../../api/analysis'
import { CopyButton } from '../../components/ui'
import {
  buildCurlCommand,
  formatSchemaType,
  parseEndpointDetails,
} from './openapi-utils'

export function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="inline-code">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

export interface EndpointCardProps {
  id: string
  method: string
  path: string
  op: OpenApiOperation
  spec: OpenApiDoc | null
  isOpen: boolean
  onToggle: (id: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export const EndpointCard = memo(function EndpointCard({
  id,
  method,
  path,
  op,
  spec,
  isOpen,
  onToggle,
  onNotify,
}: EndpointCardProps) {
  const parsed = useMemo(() => parseEndpointDetails(op, spec), [op, spec])

  const curl = useMemo(
    () => (isOpen ? buildCurlCommand(method, path, parsed.reqExample) : ''),
    [isOpen, method, parsed.reqExample, path]
  )

  return (
    <div className="endpoint-card">
      <button
        type="button"
        className="endpoint-head"
        onClick={() => onToggle(id)}
        aria-expanded={isOpen}
      >
        <div className="endpoint-head-main">
          <div className="endpoint-route">
            <span className={`method-badge method-${method.toLowerCase()}`}>{method}</span>
            <span className="mono endpoint-path">{path}</span>
          </div>
          {op.summary && <span className="endpoint-summary">{op.summary}</span>}
        </div>
        {isOpen ? (
          <ChevronDown size={15} style={{ flexShrink: 0 }} />
        ) : (
          <ChevronRight size={15} style={{ flexShrink: 0 }} />
        )}
      </button>

      {isOpen && (
        <div className="endpoint-body">
          {op.description && (
            <p className="endpoint-desc">{renderInlineCode(op.description)}</p>
          )}

          {parsed.reqProps.length > 0 && (
            <div className="endpoint-section">
              <div className="endpoint-section-title">请求参数（JSON Body）</div>
              <div className="docs-params-list">
                {parsed.reqProps.map(({ name, schema }) => (
                  <div key={name} className="docs-param-item">
                    <div className="docs-param-head">
                      <code className="inline-code">{name}</code>
                      <span className="mono docs-param-type">{formatSchemaType(schema)}</span>
                      {parsed.reqRequired.has(name) && (
                        <span className="chip chip-warning">必填</span>
                      )}
                    </div>
                    {schema.description && (
                      <div className="docs-param-desc">
                        {renderInlineCode(schema.description)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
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

          <div className="code-card">
            <div className="code-card-head">
              <span className="mono">cURL 示例</span>
              <CopyButton
                value={curl}
                label="复制"
                copiedLabel="已复制"
                size="sm"
                onCopied={() => onNotify('cURL 示例已复制', 'success')}
                onError={() => onNotify('复制失败', 'error')}
              />
            </div>
            <pre className="code-block">{curl}</pre>
          </div>

          {parsed.resExampleJson !== null && (
            <div className="code-card">
              <div className="code-card-head">
                <span className="mono">成功响应示例（JSON）</span>
                <CopyButton
                  value={parsed.resExampleJson}
                  label="复制"
                  copiedLabel="已复制"
                  size="sm"
                  onCopied={() => onNotify('响应示例已复制', 'success')}
                  onError={() => onNotify('复制失败', 'error')}
                />
              </div>
              <pre className="code-block">{parsed.resExampleJson}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
})
