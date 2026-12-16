import type {
  OpenApiDoc,
  OpenApiMediaType,
  OpenApiOperation,
  OpenApiParameter,
  OpenApiSchema,
} from '../../api/analysis'

const HTTP_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch'])

export interface OpenApiEndpointItem {
  id: string
  method: string
  path: string
  op: OpenApiOperation
}

export interface ParsedEndpointDetails {
  reqProps: Array<{ name: string; schema: OpenApiSchema }>
  reqRequired: Set<string>
  reqExamples: Array<{ key: string; label: string; value: unknown; headers?: Record<string, string>; timeout?: number }>
  responseFields: Array<{ name: string; schema: OpenApiSchema }>
  successStatus?: string
  resExamples: ReturnType<typeof readMediaExamples>
}

export function extractEndpoints(spec: OpenApiDoc | null): OpenApiEndpointItem[] {
  const list: OpenApiEndpointItem[] = []
  for (const [routePath, pathItem] of Object.entries(spec?.paths || {})) {
    for (const [method, op] of Object.entries(pathItem || {})) {
      if (!HTTP_METHODS.has(method.toLowerCase())) continue
      list.push({
        id: `${method.toUpperCase()} ${routePath}`,
        method: method.toUpperCase(),
        path: routePath,
        op,
      })
    }
  }
  return list
}

export function resolveSchema(
  schema: OpenApiSchema | undefined,
  doc: OpenApiDoc | null
): OpenApiSchema | undefined {
  if (!schema) return undefined
  if (schema.$ref && schema.$ref.startsWith('#/components/schemas/')) {
    const name = schema.$ref.slice('#/components/schemas/'.length)
    return doc?.components?.schemas?.[name] || schema
  }
  return schema
}

function readMediaExamples(media: OpenApiMediaType | undefined) {
  const examples: ParsedEndpointDetails['reqExamples'] = Object.entries(media?.examples || {})
    .filter(([, example]) => example?.value !== undefined)
    .map(([key, example]) => {
      const details = example as { 'x-request-headers'?: Record<string, string>; 'x-request-timeout-seconds'?: number }
      return { key, label: example.summary || key, value: example.value,
        headers: details['x-request-headers'], timeout: details['x-request-timeout-seconds'] }
    })
  if (media?.example !== undefined) {
    examples.unshift({ key: '', label: '推荐示例', value: media.example })
  }
  return examples
}

export function formatSchemaType(schema: OpenApiSchema): string {
  if (schema.oneOf?.length) return schema.oneOf.map(formatSchemaType).join(' | ')
  if (schema.$ref) return schema.$ref.split('/').at(-1) || 'any'
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  if (schema.enum?.length) return schema.enum.map((v) => JSON.stringify(v)).join(' | ')
  const types = Array.isArray(schema.type) ? schema.type : [schema.type || 'any']
  return types.map((type) => type === 'array' && schema.items?.type
    ? `${formatSchemaType(schema.items)}[]`
    : type).join(' | ')
}

export function parseEndpointDetails(
  op: OpenApiOperation,
  spec: OpenApiDoc | null
): ParsedEndpointDetails {
  const reqMedia = op.requestBody?.content?.['application/json']
  const reqSchema = resolveSchema(reqMedia?.schema, spec)
  const reqProps = reqSchema?.properties
    ? Object.entries(reqSchema.properties).map(([propName, propSchema]) => ({
        name: propName,
        schema: resolveSchema(propSchema, spec) || propSchema,
      }))
    : []
  const reqRequired = new Set(reqSchema?.required || [])
  const reqExamples = readMediaExamples(reqMedia)
  const successStatus = Object.keys(op.responses || {}).find((code) => /^2\d\d$/.test(code))
  const okResponse = successStatus ? op.responses?.[successStatus] : undefined
  const responseSchema = resolveSchema(okResponse?.content?.['application/json']?.schema, spec)
  const responseFields = Object.entries(responseSchema?.properties || {}).flatMap(([name, field]) => {
    const schema = resolveSchema(field, spec) || field
    if (schema.properties && Object.keys(schema.properties).length) {
      return Object.entries(schema.properties).map(([key, child]) => ({
        name: `${name}.${key}`,
        schema: resolveSchema(child, spec) || child,
      }))
    }
    return [{ name, schema }]
  })
  const resExamples = readMediaExamples(okResponse?.content?.['application/json'])
  return { reqProps, reqRequired, reqExamples, responseFields, successStatus, resExamples }
}

export function getParameterExample(parameter: OpenApiParameter): string {
  const example = parameter.example ?? parameter.schema?.example
  return example === undefined ? (parameter.required ? `replace_${parameter.name}` : '') : String(example)
}

export function getWritePathVariable(method: string, parameter: OpenApiParameter): string | null {
  if (parameter.in !== 'path' || method === 'GET' || method === 'HEAD') return null
  return `KEMAIL_${parameter.name.toUpperCase()}`
}

export function buildCurlCommand(
  method: string,
  routePath: string,
  requestExample?: unknown,
  parameters: OpenApiParameter[] = [],
  headers: Record<string, string> = {},
  timeout?: number
): string {
  const query = new URLSearchParams()
  let path = routePath
  for (const parameter of parameters) {
    const value = getParameterExample(parameter)
    if (parameter.in === 'path') {
      const variable = getWritePathVariable(method, parameter)
      const segment = variable ? `\${${variable}:?Set ${variable}}` : encodeURIComponent(value)
      path = path.replaceAll(`{${parameter.name}}`, segment)
    }
    if (parameter.in === 'query' && value !== '') query.set(parameter.name, value)
  }
  const url = `${window.location.origin}${path}${query.size ? `?${query}` : ''}`
  const lines = [`curl -X ${method} "${url}"`, '  -H "Authorization: Bearer ${KEMAIL_API_KEY}"']
  if (timeout) lines.push(`  --max-time ${timeout}`)
  for (const [name, variable] of Object.entries(headers)) {
    lines.push(`  -H "${name}: \${${variable}:?Set ${variable}}"`)
  }
  if (method === 'POST' || method === 'PUT') {
    const bodyStr = requestExample !== undefined ? JSON.stringify(requestExample) : '{}'
    lines.push('  -H "Content-Type: application/json"', `  -d '${bodyStr.replaceAll("'", `'"'"'`)}'`)
  }
  return lines.join(' \\\n')
}
