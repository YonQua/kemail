import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listApiRouteDefinitions } from '../worker/http/routes.js'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_OPENAPI_PATH = path.join(ROOT_DIR, 'specs', 'openapi.json')
const PUBLIC_OPENAPI_PATH = path.join(ROOT_DIR, 'public', 'openapi.json')

const PATTERN_TO_OPENAPI_PATH = new Map([
  ['^\\/api\\/admin\\/tags\\/(\\d+)$', '/api/admin/tags/{tag_id}'],
  ['^\\/api\\/admin\\/messages\\/(\\d+)\\/tags$', '/api/admin/messages/{id}/tags'],
  ['^\\/api\\/admin\\/messages\\/(\\d+)\\/tags\\/(\\d+)$', '/api/admin/messages/{id}/tags/{tag_id}'],
  ['^\\/api\\/admin\\/messages\\/(\\d+)$', '/api/admin/messages/{id}'],
  ['^\\/api\\/admin\\/domains\\/([^/]+)$', '/api/admin/domains/{zone_id}'],
  ['^\\/api\\/admin\\/cleanup-rules\\/(\\d+)\\/run$', '/api/admin/cleanup-rules/{rule_id}/run'],
  ['^\\/api\\/admin\\/cleanup-rules\\/(\\d+)$', '/api/admin/cleanup-rules/{rule_id}'],
])

// Internal endpoints intentionally omitted from specs/openapi.json.
const EXEMPT_FROM_OPENAPI = new Set([
  'GET /api/admin/openapi',
  'POST /api/admin/inbox/push-ticket',
  'GET /api/admin/inbox/push',
])

const EXPECTED_PUBLIC_OPERATIONS = new Set([
  'GET /api/domains',
  'POST /api/mailboxes',
  'POST /api/messages/next',
])

const HTTP_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options'])

function collectRouteOperations() {
  const operations = new Set()
  const errors = []

  for (const route of listApiRouteDefinitions()) {
    let normalizedPath = route.path
    if (!normalizedPath && route.pattern instanceof RegExp) {
      normalizedPath = PATTERN_TO_OPENAPI_PATH.get(route.pattern.source)
      if (!normalizedPath) {
        errors.push(`Unmapped regex route pattern in check-routes-openapi.mjs: ${route.pattern}`)
        continue
      }
    }
    for (const method of Object.keys(route.operations || {})) {
      operations.add(`${method.toUpperCase()} ${normalizedPath}`)
    }
  }

  return { operations, errors }
}

function collectOpenApiOperations(spec) {
  const operations = new Set()
  for (const [routePath, pathItem] of Object.entries(spec.paths || {})) {
    for (const key of Object.keys(pathItem || {})) {
      if (HTTP_METHODS.has(key.toLowerCase())) {
        operations.add(`${key.toUpperCase()} ${routePath}`)
      }
    }
  }
  return operations
}

function collectBrokenRefs(spec, label) {
  const errors = []
  const visit = (node, pointer) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${pointer}[${index}]`))
      return
    }
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
      const segments = node.$ref.slice(2).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
      let target = spec
      for (const segment of segments) {
        target = target && typeof target === 'object' ? target[segment] : undefined
      }
      if (target === undefined) {
        errors.push(`${label}: broken $ref "${node.$ref}" at ${pointer}`)
      }
    }
    for (const [key, value] of Object.entries(node)) {
      visit(value, `${pointer}.${key}`)
    }
  }
  visit(spec, '$')
  return errors
}

function main() {
  const sourceSpec = JSON.parse(fs.readFileSync(SOURCE_OPENAPI_PATH, 'utf8'))
  const { operations: routeOps, errors } = collectRouteOperations()
  const specOps = collectOpenApiOperations(sourceSpec)

  for (const op of routeOps) {
    if (!specOps.has(op) && !EXEMPT_FROM_OPENAPI.has(op)) {
      errors.push(`Route missing from specs/openapi.json: ${op}`)
    }
  }

  for (const op of specOps) {
    if (!routeOps.has(op)) {
      errors.push(`Stale operation in specs/openapi.json not found in worker/http/routes.js: ${op}`)
    }
    if (EXEMPT_FROM_OPENAPI.has(op)) {
      errors.push(`Operation is now documented in specs/openapi.json; remove from EXEMPT_FROM_OPENAPI: ${op}`)
    }
  }

  for (const op of EXEMPT_FROM_OPENAPI) {
    if (!routeOps.has(op)) {
      errors.push(`Exempt operation no longer exists in worker/http/routes.js: ${op}`)
    }
  }

  errors.push(...collectBrokenRefs(sourceSpec, 'specs/openapi.json'))

  if (fs.existsSync(PUBLIC_OPENAPI_PATH)) {
    const publicSpec = JSON.parse(fs.readFileSync(PUBLIC_OPENAPI_PATH, 'utf8'))
    const publicOps = collectOpenApiOperations(publicSpec)
    for (const op of publicOps) {
      if (!EXPECTED_PUBLIC_OPERATIONS.has(op)) {
        errors.push(`Unexpected operation leaked into public/openapi.json: ${op}`)
      }
    }
    for (const op of EXPECTED_PUBLIC_OPERATIONS) {
      if (!publicOps.has(op)) {
        errors.push(`Expected public operation missing from public/openapi.json: ${op}`)
      }
    }
    errors.push(...collectBrokenRefs(publicSpec, 'public/openapi.json'))
  }

  if (errors.length > 0) {
    console.error('Route / OpenAPI consistency check failed:')
    for (const error of errors) console.error(`- ${error}`)
    process.exit(1)
  }

  console.log(`Route / OpenAPI check passed (${routeOps.size} routes, ${specOps.size} documented, ${EXEMPT_FROM_OPENAPI.size} exempt).`)
}

main()
