import type {
  OpenApiDoc,
  OpenApiMediaType,
  OpenApiOperation,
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
  reqExample: unknown
  resExampleJson: string | null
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

export function extractMediaExample(media: OpenApiMediaType | undefined): unknown {
  if (!media) return undefined
  if (media.example !== undefined) return media.example
  if (media.examples) {
    const first = Object.values(media.examples).find((item) => item?.value !== undefined)
    if (first) return first.value
  }
  return undefined
}

export function formatSchemaType(schema: OpenApiSchema): string {
  if (Array.isArray(schema.type)) return schema.type.join(' | ')
  if (schema.enum?.length) return schema.enum.map((v) => JSON.stringify(v)).join(' | ')
  return schema.type || 'any'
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
  const reqExample = extractMediaExample(reqMedia)
  const okResponse = op.responses?.['200'] || op.responses?.['201']
  const resExample = extractMediaExample(okResponse?.content?.['application/json'])
  const resExampleJson = resExample !== undefined ? JSON.stringify(resExample, null, 2) : null
  return { reqProps, reqRequired, reqExample, resExampleJson }
}

export function buildCurlCommand(
  method: string,
  routePath: string,
  requestExample?: unknown
): string {
  const url = `${window.location.origin}${routePath}`
  const lines = [`curl -X ${method} "${url}"`, '  -H "Authorization: Bearer ${KEMAIL_API_KEY}"']
  if (method === 'POST' || method === 'PUT') {
    const bodyStr = requestExample !== undefined ? JSON.stringify(requestExample) : '{}'
    lines.push('  -H "Content-Type: application/json"', `  -d '${bodyStr}'`)
  }
  return lines.join(' \\\n')
}
