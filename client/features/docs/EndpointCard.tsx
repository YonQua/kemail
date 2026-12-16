import { Fragment, memo, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { OpenApiDoc, OpenApiOperation } from '../../api/analysis'
import { CopyButton } from '../../components/ui'
import {
  buildCurlCommand,
  formatSchemaType,
  getParameterExample,
  getWritePathVariable,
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
  const errors = Object.entries(op.responses || {}).filter(([code]) => !/^2\d\d$/.test(code))
  const responsePrefix = '#/components/responses/'
  const parsed = useMemo(() => parseEndpointDetails(op, spec), [op, spec])

  const [exampleIndex, setExampleIndex] = useState(0)
  const selectedIndex = exampleIndex < parsed.reqExamples.length ? exampleIndex : 0
  const example = parsed.reqExamples[selectedIndex]
  const curl = isOpen ? buildCurlCommand(method, path, example?.value, op.parameters, example?.headers, example?.timeout) : ''

  const responseExample = parsed.resExamples.find(({ key }) => key === parsed.reqExamples[selectedIndex]?.key)
    ?? parsed.resExamples[0]
  const responseJson = responseExample ? JSON.stringify(responseExample.value, null, 2) : null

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

          {['path', 'query', 'header'].map((location) => {
            const parameters = (op.parameters || []).filter((parameter) => parameter.in === location)
            if (parameters.length === 0) return null
            return <div key={location} className="endpoint-section">
              <div className="endpoint-section-title">{location === 'header' ? '请求头' : location === 'path' ? '路径参数' : '查询参数'}</div>
              <div className="docs-table-wrap"><table className="docs-detail-table">
                <thead><tr><th>参数</th><th>类型</th><th>是否必填</th><th>示例</th><th>说明</th></tr></thead>
                <tbody>{parameters.map((parameter) => (
                  <tr key={parameter.name}>
                    <th scope="row"><code className="inline-code">{parameter.name}</code></th>
                    <td className="mono">{formatSchemaType(parameter.schema || {})}</td>
                    <td>{parameter.required ? '必填' : '可选'}</td>
                    <td>{getParameterExample(parameter)}</td>
                    <td>
                      {renderInlineCode(parameter.description || parameter.schema?.description || '')}
                      {getWritePathVariable(method, parameter) && (
                        <div>执行前设置 <code className="inline-code">{getWritePathVariable(method, parameter)}</code></div>
                      )}
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
          })}

          {parsed.reqProps.length > 0 && (
            <div className="endpoint-section">
              <div className="endpoint-section-title">请求体（{op.requestBody?.required ? '必填' : '可选'}）</div>
              {op.requestBody?.description && <p className="endpoint-desc">{renderInlineCode(op.requestBody.description)}</p>}
              <div className="docs-table-wrap"><table className="docs-detail-table">
                <thead><tr><th>参数</th><th>类型</th><th>是否必填</th><th>说明</th></tr></thead>
                <tbody>{parsed.reqProps.map(({ name, schema }) => {
                  const [summary, ...details] = (schema.description || '').split('\n\n')
                  return (
                  <tr key={name}>
                    <th scope="row"><code className="inline-code">{name}</code></th>
                    <td className="mono">{formatSchemaType(schema)}</td>
                    <td>{parsed.reqRequired.has(name) ? '必填' : '可选'}</td>
                    <td>{renderInlineCode(summary)}
                      {details.length > 0 && <details><summary>格式规则</summary>{renderInlineCode(details.join('\n\n'))}</details>}
                    </td>
                  </tr>
                  )
                })}</tbody>
              </table></div>
            </div>
          )}

          <div className="code-card">
            <div className="code-card-head">
              <span className="mono">cURL 示例</span>
            {parsed.reqExamples.length > 1 && (
              <label className="docs-example-picker">
                <span>请求场景</span>
                <select className="select" value={selectedIndex} onChange={(event) => setExampleIndex(event.target.selectedIndex)}>
                  {parsed.reqExamples.map(({ key, label }, index) => (
                    <option key={key} value={index}>{label}</option>
                  ))}
                </select>
              </label>
            )}
              <CopyButton
                key={parsed.reqExamples[selectedIndex]?.key}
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

          {parsed.successStatus && <div className="endpoint-section">
            <div className="endpoint-section-title">响应 · {parsed.successStatus}</div>
            {parsed.responseFields.length > 0 && <div className="docs-table-wrap"><table className="docs-detail-table">
              <thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead>
              <tbody>{parsed.responseFields.map(({ name, schema }) => (
                <tr key={name}>
                  <th scope="row"><code className="inline-code">{name}</code></th>
                  <td className="mono">{formatSchemaType(schema)}</td>
                  <td>{renderInlineCode(schema.description || '')}</td>
                </tr>
              ))}</tbody>
            </table></div>}
          </div>}

          {responseJson !== null && (
            <div className="code-card">
              <div className="code-card-head">
                <span className="mono">成功响应示例（JSON）</span>
                <CopyButton
                  key={responseExample?.key}
                  value={responseJson}
                  label="复制"
                  copiedLabel="已复制"
                  size="sm"
                  onCopied={() => onNotify('响应示例已复制', 'success')}
                  onError={() => onNotify('复制失败', 'error')}
                />
              </div>
              <pre className="code-block">{responseJson}</pre>
            </div>
          )}
          {errors.length > 0 && <details className="docs-error-details">
            <summary>错误响应（{errors.length}）</summary>
            <div className="docs-table-wrap"><table className="docs-detail-table">
              <thead><tr><th>状态码</th><th>发生条件</th><th>处理方式</th></tr></thead>
              <tbody>{errors.map(([code, entry]) => {
                const response = entry.$ref?.startsWith(responsePrefix)
                  ? spec?.components?.responses?.[entry.$ref.slice(responsePrefix.length)] || entry
                  : entry
                return (
                <tr key={code}>
                  <th scope="row" className="mono">{code}</th>
                  <td>{renderInlineCode(response.description || '')}</td>
                  <td>{renderInlineCode(response['x-docs-action'] || '查看响应中的错误信息。')}</td>
                </tr>
                )
              })}</tbody>
            </table></div>
          </details>}

        </div>
      )}
    </div>
  )
})
