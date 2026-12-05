import '../manage-src/app/main.js'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { HTML_CSP } from '../worker/shared/constants.js'
import { checkAlpineTemplate } from './check-alpine-template.mjs'

const rootDir = process.cwd()
const sourceDir = path.join(rootDir, 'manage-src')
const sourceAssetsDir = path.join(sourceDir, 'assets')
const sourceVendorDir = path.join(sourceDir, 'vendor')
const specsDir = path.join(rootDir, 'specs')
const publicDir = path.join(rootDir, 'public')
const privateOutputDir = path.join(rootDir, '.generated')
const publicAssetsDir = path.join(publicDir, 'assets')
const MANAGED_ASSET_NAMES = new Set([
  'manage',
  'api-docs',
  'ui-foundation',
  'vendor-chart',
  'vendor-alpine',
])
function isManagedAsset(filename) {
  const match = filename.match(/^([a-z-]+)\.[a-f0-9]{10}\.(css|js)$/)
  if (!match) return false
  return MANAGED_ASSET_NAMES.has(match[1])
}

function isManagedLegacyAlias(filename) {
  const match = filename.match(/^([a-z-]+)\.latest\.(css|js)$/)
  if (!match) return false
  return MANAGED_ASSET_NAMES.has(match[1])
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true })
}

function readFile(filePath) {
  return fs.readFileSync(filePath, 'utf8')
}

function writeFile(filePath, content) {
  fs.writeFileSync(filePath, content)
}

function readJson(filePath) {
  return JSON.parse(readFile(filePath))
}

function hashContent(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 10)
}

function replacePlaceholder(template, placeholder, value) {
  if (!template.includes(placeholder)) {
    throw new Error(`Missing placeholder: ${placeholder}`)
  }
  return template.replaceAll(placeholder, value)
}

function cleanupManageAssets(activeFilenames, activeModuleDirectory) {
  for (const entry of fs.readdirSync(publicAssetsDir, { withFileTypes: true })) {
    const filename = entry.name
    if (entry.isDirectory()) {
      if (/^manage\.[a-f0-9]{10}$/.test(filename) && filename !== activeModuleDirectory) {
        fs.rmSync(path.join(publicAssetsDir, filename), { recursive: true, force: true })
      }
    } else if (isManagedLegacyAlias(filename) ||
        (isManagedAsset(filename) && !activeFilenames.has(filename))) {
      fs.rmSync(path.join(publicAssetsDir, filename), { force: true })
    }
  }
}

function removeGeneratedFile(filename) {
  fs.rmSync(path.join(publicDir, filename), { force: true })
}

function buildHashedAsset(sourcePath, baseName, ext, { stripSourceMap = false } = {}) {
  const fileContent = readFile(sourcePath)
  const source = stripSourceMap ? fileContent.replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]+\s*$/, '\n') : fileContent
  const hash = hashContent(source)
  const filename = `${baseName}.${hash}.${ext}`
  return { source, filename, publicPath: `/assets/${filename}`, baseName, ext }
}

function buildManageModules(docsAsset, chartAsset, alpineAsset) {
  const root = path.join(sourceDir, 'app')
  const files = fs.readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((filename) => ({ filename, source: readFile(path.join(root, filename)) }))
  files.push({
    filename: 'entry.js',
    source: [
      `import ${JSON.stringify(docsAsset.publicPath)}`,
      `import ${JSON.stringify(chartAsset.publicPath)}`,
      "import { startManage } from './main.js'",
      `await startManage(${JSON.stringify(alpineAsset.publicPath)})`,
      '',
    ].join('\n'),
  })
  const directory = `manage.${hashContent(JSON.stringify(files))}`
  return files.map(({ filename, source }) => ({
    source,
    filename: `${directory}/${filename}`,
    publicPath: `/assets/${directory}/${filename}`,
  }))
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeAttr(value) {
  return escapeHtml(value)
}

function prettyJson(value) {
  return JSON.stringify(value, null, 2)
}

function safeInlineJson(value) {
  return prettyJson(value).replaceAll('<', '\\u003c')
}

function cloneJsonValue(value) {
  return JSON.parse(JSON.stringify(value))
}

function isHttpOperationMethod(value) {
  return ['get', 'post', 'put', 'delete', 'patch'].includes(value)
}

function decodeJsonPointerSegment(value) {
  return String(value || '')
    .replaceAll('~1', '/')
    .replaceAll('~0', '~')
}

function resolveLocalRef(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return null

  let current = root
  for (const segment of ref
    .slice(2)
    .split('/')
    .map((part) => decodeJsonPointerSegment(part))) {
    if (!current || typeof current !== 'object' || !(segment in current)) {
      return null
    }
    current = current[segment]
  }

  return current
}

function filterSpecByTags(spec, allowedTags, overrides = {}) {
  const allowedTagSet = new Set(allowedTags)
  const excludedPathSet = new Set(overrides.excludePaths || [])
  const nextSpec = cloneJsonValue(spec)
  const filteredPaths = {}
  const allowedOperationKeys = new Set()

  for (const [pathKey, pathItem] of Object.entries(spec.paths || {})) {
    if (excludedPathSet.has(pathKey)) continue
    const nextPathItem = {}

    Object.entries(pathItem || {}).forEach(([key, value]) => {
      if (!isHttpOperationMethod(key)) {
        nextPathItem[key] = cloneJsonValue(value)
      }
    })

    let hasOperation = false
    Object.entries(pathItem || {}).forEach(([method, operation]) => {
      if (!isHttpOperationMethod(method)) return
      const operationTags = Array.isArray(operation?.tags) ? operation.tags : []
      const shouldInclude =
        operationTags.some((tag) => allowedTagSet.has(tag)) ||
        (operationTags.length === 0 && allowedTagSet.has('external-core'))

      if (!shouldInclude) return
      nextPathItem[method] = cloneJsonValue(operation)
      allowedOperationKeys.add(`${method} ${pathKey}`)
      hasOperation = true
    })

    if (hasOperation) {
      filteredPaths[pathKey] = nextPathItem
    }
  }

  nextSpec.paths = filteredPaths
  nextSpec.tags = (Array.isArray(spec.tags) ? spec.tags : [])
    .filter((tag) => allowedTagSet.has(tag.name))
    .map((tag) => cloneJsonValue(tag))

  const docsMeta = cloneJsonValue(spec['x-docs'] || {})
  if (Array.isArray(docsMeta.quickstart)) {
    docsMeta.quickstart = docsMeta.quickstart.filter((entry) =>
      allowedOperationKeys.has(`${String(entry.method || '').toLowerCase()} ${entry.path}`)
    )
  }

  if (overrides.contractInfo) docsMeta.contractInfo = overrides.contractInfo
  if (overrides.responseEnvelope) docsMeta.responseEnvelope = overrides.responseEnvelope
  nextSpec['x-docs'] = docsMeta

  if (nextSpec.info) {
    if (overrides.infoTitle) nextSpec.info.title = overrides.infoTitle
    if (overrides.infoDescription) nextSpec.info.description = overrides.infoDescription
  }

  if (Array.isArray(overrides.servers)) {
    nextSpec.servers = cloneJsonValue(overrides.servers)
  }

  const bearerAuth = nextSpec.components?.securitySchemes?.BearerAuth
  if (bearerAuth && overrides.securityDescription) {
    bearerAuth.description = overrides.securityDescription
  }

  return nextSpec
}

function collectUsedSecuritySchemes(spec) {
  const usedNames = new Set()

  const recordSecurity = (value) => {
    if (!Array.isArray(value)) return
    value.forEach((item) => {
      if (!item || typeof item !== 'object') return
      Object.keys(item).forEach((name) => usedNames.add(name))
    })
  }

  recordSecurity(spec.security)

  Object.values(spec.paths || {}).forEach((pathItem) => {
    Object.entries(pathItem || {}).forEach(([method, operation]) => {
      if (!isHttpOperationMethod(method)) return
      recordSecurity(operation?.security)
    })
  })

  return usedNames
}

function collectReferencedComponents(spec) {
  const usedEntries = new Map()
  const visitedRefs = new Set()

  const markUsedEntry = (section, name) => {
    if (!section || !name) return
    if (!usedEntries.has(section)) {
      usedEntries.set(section, new Set())
    }
    usedEntries.get(section).add(name)
  }

  const visit = (value) => {
    if (!value || typeof value !== 'object') return

    if (Array.isArray(value)) {
      value.forEach((item) => visit(item))
      return
    }

    Object.entries(value).forEach(([key, nestedValue]) => {
      if (
        key === '$ref' &&
        typeof nestedValue === 'string' &&
        nestedValue.startsWith('#/components/')
      ) {
        if (visitedRefs.has(nestedValue)) return
        visitedRefs.add(nestedValue)

        const segments = nestedValue
          .slice(2)
          .split('/')
          .map((part) => decodeJsonPointerSegment(part))
        if (segments[0] !== 'components' || segments.length < 3) return

        const section = segments[1]
        const name = segments.slice(2).join('/')
        markUsedEntry(section, name)
        visit(resolveLocalRef(spec, nestedValue))
        return
      }

      visit(nestedValue)
    })
  }

  visit(spec.paths)
  visit(spec.webhooks)

  const usedSecuritySchemes = collectUsedSecuritySchemes(spec)
  if (usedSecuritySchemes.size > 0) {
    usedEntries.set('securitySchemes', usedSecuritySchemes)
  }

  return usedEntries
}

function pruneUnusedComponents(spec) {
  const components = spec.components
  if (!components || typeof components !== 'object') return spec

  const usedEntries = collectReferencedComponents(spec)
  const nextComponents = {}

  Object.entries(components).forEach(([section, value]) => {
    if (!value || typeof value !== 'object') return
    const usedNames = usedEntries.get(section)
    if (!usedNames || usedNames.size === 0) return

    const filteredEntries = Object.fromEntries(
      Object.entries(value).filter(([name]) => usedNames.has(name))
    )
    if (Object.keys(filteredEntries).length > 0) {
      nextComponents[section] = filteredEntries
    }
  })

  if (Object.keys(nextComponents).length === 0) {
    delete spec.components
    return spec
  }

  spec.components = nextComponents
  return spec
}

function stripVendorExtensions(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripVendorExtensions(item))
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.startsWith('x-'))
      .map(([key, nestedValue]) => [key, stripVendorExtensions(nestedValue)])
  )
}

function sanitizeSpecForMachineConsumers(spec, options = {}) {
  let nextSpec = cloneJsonValue(spec)

  if (options.pruneUnusedComponents) {
    nextSpec = pruneUnusedComponents(nextSpec)
  }

  if (options.stripServers) {
    delete nextSpec.servers
  }

  if (options.stripVendorExtensions) {
    nextSpec = stripVendorExtensions(nextSpec)
  }

  return nextSpec
}

function renderDocsAppHtml(template, options) {
  return [
    ['__API_DOCS_TITLE__', escapeHtml(options.title || 'kemail API Docs')],
    ['__API_DOCS_META_DESCRIPTION__', escapeAttr(options.description || '')],
    ['__UI_FOUNDATION_CSS__', options.foundationCssPath],
    ['__API_DOCS_CSS__', options.docsCssPath],
    ['__API_DOCS_JS__', options.docsJsPath],
    ['__API_DOCS_BOOTSTRAP__', safeInlineJson(options.bootstrap || {})],
  ].reduce((html, [placeholder, value]) => replacePlaceholder(html, placeholder, value), template)
}

function buildManageAssets() {
  const htmlTemplate = readFile(path.join(sourceDir, 'index.html'))
  const docsAppTemplate = readFile(path.join(sourceDir, 'api-docs.html'))
  checkAlpineTemplate(htmlTemplate, 'manage-src/index.html')
  checkAlpineTemplate(docsAppTemplate, 'manage-src/api-docs.html')
  ensureDir(publicAssetsDir)
  const fullOpenapiSpec = readJson(path.join(specsDir, 'openapi.json'))
  const publicDocsSpec = sanitizeSpecForMachineConsumers(
    filterSpecByTags(fullOpenapiSpec, ['external-core'], {
      excludePaths: ['/api/version'],
      infoTitle: 'kemail API Docs',
      infoDescription:
        'kemail 的公开主链接口契约。公开发布的 `/openapi.json` 与 `/api-docs` 提供域名查询、地址生成与邮件消费。',
      contractInfo:
        '公开 `/openapi.json` 提供随机发号和消费下一封邮件的两步主链。自选地址前可查询可发放域名。',
      securityDescription:
        '统一使用 `Authorization: Bearer <TOKEN>`。`READ_API_KEY` 用于只读，`CONSUME_API_KEY` 可标记已读或删除，`ADMIN_API_KEY` 还可读取原始 MIME。三者均可查域名和发号。',
    }),
    {
      pruneUnusedComponents: true,
    }
  )
  const publicOpenapiSpec = sanitizeSpecForMachineConsumers(publicDocsSpec, {
    stripVendorExtensions: true,
    stripServers: true,
  })
  const adminOpenapiSpec = filterSpecByTags(
    fullOpenapiSpec,
    [
      'external-core',
      'external-ops',
      'admin-mail',
      'admin-analytics',
      'admin-domains',
      'admin-governance',
    ],
    {
      infoTitle: 'kemail Admin API Docs',
      infoDescription:
        'kemail 的完整后台与高级接口契约，包含公开主链、调试/回溯接口与后台管理接口。此版本只通过管理员受保护入口提供。',
      contractInfo: '完整后台契约只通过管理页中的受保护入口提供，不对公开访客直接暴露。',
    }
  )

  const foundationCssAsset = buildHashedAsset(
    path.join(sourceAssetsDir, 'ui-foundation.css'),
    'ui-foundation',
    'css'
  )
  const cssAsset = buildHashedAsset(path.join(sourceAssetsDir, 'manage.css'), 'manage', 'css')
  const apiDocsCssAsset = buildHashedAsset(
    path.join(sourceAssetsDir, 'api-docs.css'),
    'api-docs',
    'css'
  )
  const apiDocsJsAsset = buildHashedAsset(
    path.join(sourceAssetsDir, 'api-docs.js'),
    'api-docs',
    'js'
  )
  const chartAsset = buildHashedAsset(
    path.join(sourceVendorDir, 'chart.umd.min.js'),
    'vendor-chart',
    'js',
    { stripSourceMap: true }
  )
  const alpineAsset = buildHashedAsset(
    path.join(sourceVendorDir, 'alpine.cdn.min.js'),
    'vendor-alpine',
    'js'
  )
  const modules = buildManageModules(apiDocsJsAsset, chartAsset, alpineAsset)
  const jsAsset = modules.find((asset) => asset.filename.endsWith('/entry.js'))
  const assets = [
    foundationCssAsset,
    cssAsset,
    apiDocsCssAsset,
    apiDocsJsAsset,
    ...modules,
    chartAsset,
    alpineAsset,
  ]

  const moduleDirectory = jsAsset.filename.split('/')[0]
  cleanupManageAssets(new Set(assets.map((asset) => asset.filename)), moduleDirectory)
  assets.forEach((asset) => {
    const filename = path.join(publicAssetsDir, asset.filename)
    ensureDir(path.dirname(filename))
    writeFile(filename, asset.source)
  })

  const html = [
    ['__UI_FOUNDATION_CSS__', foundationCssAsset.publicPath],
    ['__MANAGE_CSS__', cssAsset.publicPath],
    ['__API_DOCS_CSS__', apiDocsCssAsset.publicPath],
    ['__MANAGE_JS__', jsAsset.publicPath],
  ].reduce(
    (template, [placeholder, assetPath]) => replacePlaceholder(template, placeholder, assetPath),
    htmlTemplate
  )
  writeFile(path.join(publicDir, 'index.html'), html)
  writeFile(
    path.join(publicDir, 'api-docs.html'),
    renderDocsAppHtml(docsAppTemplate, {
      title: publicDocsSpec.info?.title || 'kemail API Docs',
      description: publicDocsSpec.info?.description || '',
      foundationCssPath: foundationCssAsset.publicPath,
      docsCssPath: apiDocsCssAsset.publicPath,
      docsJsPath: apiDocsJsAsset.publicPath,
      bootstrap: {
        title: publicDocsSpec.info?.title || 'kemail API Docs',
        description: publicDocsSpec.info?.description || '',
        mode: 'public',
        machineHref: '/openapi.json',
        machineLabel: '/openapi.json',
        specUrl: '/api-docs-spec.json',
      },
    })
  )
  removeGeneratedFile('admin-api-docs.html')
  writeFile(path.join(publicDir, 'api-docs-spec.json'), `${prettyJson(publicDocsSpec)}\n`)
  writeFile(path.join(publicDir, 'openapi.json'), `${prettyJson(publicOpenapiSpec)}\n`)
  ensureDir(privateOutputDir)
  writeFile(path.join(privateOutputDir, 'admin-openapi.json'), `${prettyJson(adminOpenapiSpec)}\n`)
  // Remove the former public artifact so existing checkouts cannot upload it.
  removeGeneratedFile('admin-openapi.json')

  const headerLines = [
    '/index.html',
    '  Content-Type: text/html; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    `  Content-Security-Policy: ${HTML_CSP}`,
    '',
    '/',
    '  Content-Type: text/html; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    `  Content-Security-Policy: ${HTML_CSP}`,
    '',
    '/api-docs',
    '  Content-Type: text/html; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    `  Content-Security-Policy: ${HTML_CSP}`,
    '',
    '/api-docs.html',
    '  Content-Type: text/html; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    `  Content-Security-Policy: ${HTML_CSP}`,
    '',
    '/openapi.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '',
    '/api-docs-spec.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: no-store',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '',
  ]

  assets.forEach((asset) => {
    headerLines.push(asset.publicPath)
    headerLines.push('  Cache-Control: public, max-age=31536000, immutable')
    headerLines.push('  X-Content-Type-Options: nosniff')
    headerLines.push('')
  })

  writeFile(path.join(publicDir, '_headers'), headerLines.join('\n'))

  process.stdout.write(
    JSON.stringify(
      {
        css: cssAsset.publicPath,
        foundationCss: foundationCssAsset.publicPath,
        js: jsAsset.publicPath,
        apiDocsCss: apiDocsCssAsset.publicPath,
        apiDocsJs: apiDocsJsAsset.publicPath,
        chart: chartAsset.publicPath,
        alpine: alpineAsset.publicPath,
        docs: '/api-docs',
        docsSpec: '/api-docs-spec.json',
        openapi: '/openapi.json',
        adminOpenapi: '/api/admin/openapi',
      },
      null,
      2
    ) + '\n'
  )
}

buildManageAssets()
