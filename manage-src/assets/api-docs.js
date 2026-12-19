;(function () {
  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function slugify(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  }

  function prettyJson(value) {
    return JSON.stringify(value, null, 2)
  }

  function readMediaExample(media) {
    if (!media || typeof media !== 'object') return null
    if (Object.prototype.hasOwnProperty.call(media, 'example')) return media.example

    const examples = media.examples
    if (examples && typeof examples === 'object') {
      const firstExample = Object.values(examples).find((item) => item && 'value' in item)
      if (firstExample) return firstExample.value
    }

    if (media.schema && Object.prototype.hasOwnProperty.call(media.schema, 'example')) {
      return media.schema.example
    }

    return null
  }

  function readMediaExamples(media) {
    if (!media || typeof media !== 'object') return []
    const entries = []

    if (Object.prototype.hasOwnProperty.call(media, 'example')) {
      entries.push({ key: 'example', label: '推荐示例', value: media.example })
    }

    const examples = media.examples
    if (examples && typeof examples === 'object') {
      entries.push(
        ...Object.entries(examples)
          .filter(([, item]) => item && Object.prototype.hasOwnProperty.call(item, 'value'))
          .map(([key, item]) => ({
            key,
            label: item.summary || key,
            value: item.value,
            headers: item['x-request-headers'],
            timeout: item['x-request-timeout-seconds'],
          }))
      )
    }

    if (
      entries.length === 0 &&
      media.schema &&
      Object.prototype.hasOwnProperty.call(media.schema, 'example')
    ) {
      entries.push({ key: 'schema-example', label: '示例', value: media.schema.example })
    }

    return entries
  }

  function getOperationParameters(pathItem, operation) {
    const pathParameters = Array.isArray(pathItem?.parameters) ? pathItem.parameters : []
    const operationParameters = Array.isArray(operation?.parameters) ? operation.parameters : []
    return [...pathParameters, ...operationParameters]
  }

  function getParameterExample(parameter) {
    if (Object.prototype.hasOwnProperty.call(parameter, 'example')) return parameter.example
    if (parameter?.schema && Object.prototype.hasOwnProperty.call(parameter.schema, 'example')) {
      return parameter.schema.example
    }
    if (parameter?.required) return `replace_${parameter.name}`
    return ''
  }

  function buildResolvedOperationUrl(serverUrl, pathKey, pathItem, operation) {
    const parameters = getOperationParameters(pathItem, operation)
    let resolvedPath = pathKey
    const searchParams = new URLSearchParams()

    parameters.forEach((parameter) => {
      const example = getParameterExample(parameter)
      if (parameter?.in === 'path') {
        resolvedPath = resolvedPath.replaceAll(
          `{${parameter.name}}`,
          encodeURIComponent(String(example || parameter.name))
        )
      }

      if (parameter?.in === 'query' && example !== '') {
        searchParams.set(parameter.name, String(example))
      }
    })

    const query = searchParams.toString()
    return `${serverUrl}${resolvedPath}${query ? `?${query}` : ''}`
  }

  function getSuccessResponse(operation) {
    const responseEntries = Object.entries(operation?.responses || {})
    return (
      responseEntries.find(([status]) => /^2\d\d$/.test(status)) ||
      responseEntries.find(([status]) => status === 'default') ||
      null
    )
  }

  function toPythonLiteral(value, indent = 0) {
    const space = ' '.repeat(indent)
    const childSpace = ' '.repeat(indent + 4)

    if (value === null) return 'None'
    if (value === true) return 'True'
    if (value === false) return 'False'
    if (typeof value === 'number') return String(value)
    if (typeof value === 'string') return JSON.stringify(value)
    if (Array.isArray(value)) {
      if (value.length === 0) return '[]'
      return `[\n${value
        .map((item) => `${childSpace}${toPythonLiteral(item, indent + 4)}`)
        .join(',\n')}\n${space}]`
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value)
      if (entries.length === 0) return '{}'
      return `{\n${entries
        .map(
          ([key, item]) =>
            `${childSpace}${JSON.stringify(key)}: ${toPythonLiteral(item, indent + 4)}`
        )
        .join(',\n')}\n${space}}`
    }
    return JSON.stringify(String(value))
  }

  function buildCurlExample(method, url, requestBody, headers = {}, timeout) {
    const lines = [
      `curl -X ${method.toUpperCase()} "${url}"`,
      '  -H "Authorization: Bearer YOUR_TOKEN"',
      '  -H "Accept: application/json"',
    ]

    if (timeout) lines.push(`  --max-time ${timeout}`)
    for (const [name, variable] of Object.entries(headers)) {
      lines.push(`  -H "${name}: \${${variable}:?Set ${variable}}"`)
    }
    if (requestBody != null) {
      lines.push('  -H "Content-Type: application/json"')
      lines.push(`  -d '${prettyJson(requestBody).replaceAll("'", `'"'"'`)}'`)
    }

    return lines.join(' \\\n')
  }

  function buildPythonExample(method, url, requestBody, headers = {}, timeout = 30) {
    const lines = [
      'import requests',
      '',
      `url = "${url}"`,
      'headers = {',
      '    "Authorization": "Bearer YOUR_TOKEN",',
      '    "Accept": "application/json",',
    ]

    if (Object.keys(headers).length) lines.unshift('import os')
    for (const [name, variable] of Object.entries(headers)) {
      lines.push(`    "${name}": os.environ["${variable}"],`)
    }
    if (requestBody != null) {
      lines.push('    "Content-Type": "application/json",')
    }

    lines.push('}')
    lines.push('')
    lines.push(`response = requests.${method.toLowerCase()}(`)
    lines.push('    url,')
    lines.push('    headers=headers,')
    if (requestBody != null) {
      lines.push(`    json=${toPythonLiteral(requestBody, 4).replace(/\n/g, '\n    ')},`)
    }
    lines.push(`    timeout=${timeout},`)
    lines.push(')')
    lines.push('response.raise_for_status()')
    lines.push('print(response.json())')
    return lines.join('\n')
  }

  function buildJsExample(method, url, requestBody, headers = {}, timeout) {
    const lines = [
      `const response = await fetch("${url}", {`,
      `  method: "${method.toUpperCase()}",`,
      ...(timeout ? [`  signal: AbortSignal.timeout(${timeout * 1000}),`] : []),
      '  headers: {',
      '    "Authorization": "Bearer YOUR_TOKEN",',
      '    "Accept": "application/json",',
    ]

    for (const [name, variable] of Object.entries(headers)) {
      lines.unshift(`const ${variable} = "" // 填入请求编号，重试沿用原值`,
        `if (!${variable}) throw new Error("Set ${variable}")`)
      lines.push(`    "${name}": ${variable},`)
    }
    if (requestBody != null) {
      lines.push('    "Content-Type": "application/json",')
    }

    lines.push('  },')
    if (requestBody != null) {
      lines.push(`  body: JSON.stringify(${prettyJson(requestBody).replace(/\n/g, '\n  ')}),`)
    }
    lines.push('})')
    lines.push('')
    lines.push('if (!response.ok) {')
    lines.push('  throw new Error(`HTTP ${response.status}`)')
    lines.push('}')
    lines.push('')
    lines.push('const data = await response.json()')
    lines.push('console.log(data)')
    return lines.join('\n')
  }

  function renderParameterTable(parameters, location) {
    const rows = parameters.filter((parameter) => parameter?.in === location)
    if (rows.length === 0) return ''

    const locationLabel = location === 'header' ? '请求头' : location === 'path' ? '路径参数' : '查询参数'
    const body = rows
      .map((parameter) => {
        const example = getParameterExample(parameter)
        const schemaType = parameter?.schema?.type || 'string'
        return `<tr>
          <td><span class="docs-view__param-name">${escapeHtml(parameter.name)}</span></td>
          <td>${parameter.required ? '<span class="docs-view__pill docs-view__pill--required">必填</span>' : '可选'}</td>
          <td>${escapeHtml(schemaType)}</td>
          <td>${escapeHtml(example)}</td>
          <td>${escapeHtml(parameter.description || '')}</td>
        </tr>`
      })
      .join('')

    return `<section class="docs-view__block">
      <h4>${locationLabel}</h4>
      <div class="docs-view__table-wrap">
        <table class="docs-view__table">
          <thead>
            <tr>
              <th>名称</th>
              <th>必填</th>
              <th>类型</th>
              <th>示例</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </section>`
  }

  function renderCodeBlock(code, copyLabel = '复制') {
    return `<div class="docs-view__code-wrap">
      <button type="button" class="docs-view__copy-btn" data-copy-label="${escapeHtml(copyLabel)}">${escapeHtml(copyLabel)}</button>
      <pre class="docs-view__code-block"><code>${escapeHtml(code)}</code></pre>
    </div>`
  }

  function inlineCode(value) {
    return escapeHtml(value).replace(/`([^`]+)`/g, '<code>$1</code>')
  }

  function resolveSchema(schema, spec) {
    const prefix = '#/components/schemas/'
    return schema?.$ref?.startsWith(prefix)
      ? spec.components?.schemas?.[schema.$ref.slice(prefix.length)] || schema
      : schema || {}
  }

  function schemaType(schema) {
    if (schema.oneOf?.length) return schema.oneOf.map(schemaType).join(' | ')
    if (schema.$ref) return schema.$ref.split('/').at(-1) || 'any'
    if (Object.hasOwn(schema, 'const')) return JSON.stringify(schema.const)
    if (schema.enum?.length) return schema.enum.map((value) => JSON.stringify(value)).join(' | ')
    const types = Array.isArray(schema.type) ? schema.type : [schema.type || 'any']
    return types.map((type) => type === 'array' && schema.items?.type
      ? `${schemaType(schema.items)}[]`
      : type).join(' | ')
  }

  function renderDetailTable(headings, rows) {
    if (!rows.length) return ''
    return `<div class="docs-view__table-wrap"><table class="docs-view__table docs-view__detail-table">
      <thead><tr>${headings.map((heading) => `<th scope="col">${escapeHtml(heading)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([name, ...cells]) => `<tr><th scope="row"><code>${escapeHtml(name)}</code></th>
        ${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`
  }

  function renderRequestBody(operation, spec) {
    const requestBody = operation.requestBody
    const media = requestBody?.content?.['application/json']
    if (!media) return ''
    const schema = resolveSchema(media.schema, spec)
    const rows = Object.entries(schema.properties || {}).map(([name, property]) => {
      const field = resolveSchema(property, spec)
      const [summary, ...details] = (field.description || '').split('\n\n')
      return [name, `<code>${escapeHtml(schemaType(field))}</code>`,
        schema.required?.includes(name) ? '必填' : '可选',
        inlineCode(summary) + (details.length ? `<details><summary>格式规则</summary>${inlineCode(details.join('\n\n'))}</details>` : '')]
    })

    return `<section class="docs-view__block">
      <h4>请求体（${requestBody.required ? '必填' : '可选'}）</h4>
      ${requestBody.description ? `<p class="docs-view__callout">${inlineCode(requestBody.description)}</p>` : ''}
      ${renderDetailTable(['参数', '类型', '是否必填', '说明'], rows)}
    </section>`
  }

  const exampleLanguages = [
    { label: 'cURL', copyLabel: '复制 cURL', build: buildCurlExample },
    { label: 'Python', copyLabel: '复制 Python', build: buildPythonExample },
    { label: 'JavaScript', copyLabel: '复制 JS', build: buildJsExample },
  ]

  function renderCodeExamples(serverUrl, pathKey, pathItem, operation) {
    const url = buildResolvedOperationUrl(serverUrl, pathKey, pathItem, operation)
    const scenarios = readMediaExamples(operation.requestBody?.content?.['application/json'])

    return `<section class="docs-view__block">
      <h4>调用示例</h4>
      <div class="docs-view__code-examples" data-path="${escapeHtml(pathKey)}"
        data-method="${escapeHtml(operation.method)}" data-url="${escapeHtml(url)}">
        ${scenarios.length > 1 ? `<label class="docs-view__scenario">
          <span>请求场景</span>
          <select>
            ${scenarios.map(({ label }, index) =>
              `<option value="${index}">${escapeHtml(label)}</option>`).join('')}
          </select>
        </label>` : ''}
        <div class="docs-view__code-tabs" role="group" aria-label="调用示例语言">
          ${exampleLanguages.map(({ label }, index) =>
            `<button type="button" class="docs-view__code-tab${index === 0 ? ' is-active' : ''}"
              aria-pressed="${index === 0}">${escapeHtml(label)}</button>`).join('')}
        </div>
        <div class="docs-view__code-output">
          ${renderCodeBlock(buildCurlExample(operation.method, url, scenarios[0]?.value, scenarios[0]?.headers, scenarios[0]?.timeout), '复制 cURL')}
        </div>
      </div>
    </section>`
  }

  function renderResponseExample(operation, spec) {
    const success = getSuccessResponse(operation)
    if (!success) return ''
    const [status, response] = success
    const media = response.content?.['application/json']
    const example = readMediaExample(media)
    const schema = resolveSchema(media?.schema, spec)
    const fields = Object.entries(schema.properties || {}).flatMap(([name, property]) => {
      const field = resolveSchema(property, spec)
      const children = Object.entries(field.properties || {})
      return children.length ? children.map(([key, child]) =>
        [`${name}.${key}`, resolveSchema(child, spec)]) : [[name, field]]
    })
    const rows = fields.map(([name, field]) =>
      [name, `<code>${escapeHtml(schemaType(field))}</code>`, inlineCode(field.description)])

    return `<section class="docs-view__block">
      <h4>响应 · ${escapeHtml(status)}</h4>
      ${renderDetailTable(['字段', '类型', '说明'], rows)}
      ${example == null ? '' : `<div class="docs-view__response-output">${renderCodeBlock(prettyJson(example), '复制返回')}</div>`}
    </section>`
  }

  function renderErrorResponses(operation, spec) {
    const errors = Object.entries(operation.responses || {}).filter(([status]) => !/^2\d\d$/.test(status) && status !== 'default')
    if (!errors.length) return ''

    return `<details class="docs-view__block docs-view__errors">
      <summary>错误响应（${errors.length}）</summary>
      ${renderDetailTable(['状态码', '发生条件', '处理方式'], errors.map(([status, entry]) => {
        const prefix = '#/components/responses/'
        const response = entry.$ref?.startsWith(prefix)
          ? spec.components?.responses?.[entry.$ref.slice(prefix.length)] || entry
          : entry
        return [status, inlineCode(response.description), inlineCode(response['x-docs-action'] || '查看响应中的错误信息。')]
      }))}
    </details>`
  }

  function permissionLabel(operation) {
    const permission = operation['x-permission'] || 'read'
    if (permission === 'public') return '公开接口'
    if (permission === 'admin') return '管理员密钥'
    if (permission === 'consume') return '消费或管理员密钥'
    return '只读、消费或管理员密钥'
  }

  function scopeLabel(operation) {
    return operation['x-scope'] === 'admin' ? '后台管理' : '对外集成'
  }

  function renderOperationCard(serverUrl, pathKey, pathItem, method, operation, spec) {
    const parameters = getOperationParameters(pathItem, operation)
    const successResponse = getSuccessResponse(operation)
    const successStatus = successResponse ? successResponse[0] : '200'

    return `<article class="docs-view__operation-card" id="${escapeHtml(`operation-${method}-${slugify(pathKey)}`)}">
      <div class="docs-view__operation-topline">
        <span class="docs-view__pill docs-view__pill--method">${escapeHtml(method.toUpperCase())}</span>
        <span class="docs-view__pill docs-view__pill--scope">${escapeHtml(scopeLabel(operation))}</span>
        <span class="docs-view__pill docs-view__pill--permission">${escapeHtml(permissionLabel(operation))}</span>
      </div>
      <h3 class="docs-view__operation-path">${escapeHtml(pathKey)}</h3>
      <p class="docs-view__operation-summary">${escapeHtml(operation.summary || '')}</p>
      <div class="docs-view__meta-grid">
        <div class="docs-view__meta-box">
          <span>接口说明</span>
          <strong>${escapeHtml(operation.description || '未补充额外说明')}</strong>
        </div>
        <div class="docs-view__meta-box">
          <span>成功响应</span>
          <strong>${escapeHtml(successStatus)}</strong>
        </div>
        <div class="docs-view__meta-box">
          <span>契约来源</span>
          <strong>${escapeHtml(operation.operationId || '') || '-'}</strong>
        </div>
      </div>
      ${renderParameterTable(parameters, 'path')}
      ${renderParameterTable(parameters, 'query')}
      ${renderParameterTable(parameters, 'header')}
      ${renderRequestBody(operation, spec)}
      ${renderCodeExamples(serverUrl, pathKey, pathItem, operation)}
      ${renderResponseExample(operation, spec)}
      ${renderErrorResponses(operation, spec)}
    </article>`
  }

  function renderOverviewCards(spec, options) {
    const securityDescription =
      spec.components?.securitySchemes?.BearerAuth?.description || '统一使用 Bearer API Key'
    const responseEnvelope =
      spec['x-docs']?.responseEnvelope ||
      '所有接口默认返回 `{ ok: true, ... }` 或 `{ ok: false, error: "..." }`'
    const contractInfo =
      spec['x-docs']?.contractInfo || '推荐把 `/openapi.json` 作为 AI 与第三方工具的单一契约源'

    return [
      {
        kicker: options.mode === 'admin' ? '内部模式' : '公开模式',
        title: options.mode === 'admin' ? '当前查看内部接口文档' : '当前查看公开主链接口',
        description:
          options.mode === 'admin'
            ? '此视图包含公开主链、调试回溯与后台管理能力，仅管理员密钥可见。'
            : '此视图只保留最推荐给第三方自动化与 AI 的主链能力。',
      },
      {
        kicker: '鉴权',
        title: '统一使用 Bearer API Key',
        description: securityDescription,
      },
      {
        kicker: '契约入口',
        title: '人类文档与机器契约分层提供',
        description: contractInfo || responseEnvelope,
      },
    ]
      .map(
        (item) => `<article class="docs-view__overview-card">
          <span>${escapeHtml(item.kicker)}</span>
          <strong>${escapeHtml(item.title)}</strong>
          <p>${escapeHtml(item.description)}</p>
        </article>`
      )
      .join('')
  }

  function renderQuickstartCards(operationMap, spec) {
    const quickstart = Array.isArray(spec['x-docs']?.quickstart) ? spec['x-docs'].quickstart : []
    if (quickstart.length === 0) return ''

    return `<section class="docs-view__section">
      <div class="docs-view__section-head">
        <div>
          <p class="docs-view__section-kicker">Quick Start</p>
          <h2>最常见调用流程</h2>
          <p class="docs-view__section-intro">先跑通主链，再根据侧栏进入具体接口。</p>
        </div>
      </div>
      <div class="docs-view__quickstart-grid">
        ${quickstart
          .map((entry) => {
            const operation = operationMap.get(
              `${String(entry.method || '').toLowerCase()} ${entry.path}`
            )
            if (!operation) return ''
            return `<article class="docs-view__quickstart-card">
              <span>${escapeHtml(entry.kicker || '推荐流程')}</span>
              <strong>${escapeHtml(entry.title || operation.summary || '')}</strong>
              <p>${escapeHtml(entry.description || operation.description || '')}</p>
              <code>${escapeHtml(`${String(entry.method || '').toUpperCase()} ${entry.path}`)}</code>
            </article>`
          })
          .join('')}
      </div>
    </section>`
  }

  function renderEmbeddedQuickstart(operationMap, spec) {
    const quickstart = Array.isArray(spec['x-docs']?.quickstart) ? spec['x-docs'].quickstart : []
    if (quickstart.length === 0) return ''

    const items = quickstart
      .map((entry) => {
        const operation = operationMap.get(
          `${String(entry.method || '').toLowerCase()} ${entry.path}`
        )
        if (!operation) return ''
        const anchor = `operation-${String(entry.method || '').toLowerCase()}-${slugify(entry.path)}`
        return `<a class="docs-view__guide-step" href="#${escapeHtml(anchor)}">
          <span>${escapeHtml(entry.kicker || '推荐流程')}</span>
          <strong>${escapeHtml(entry.title || operation.summary || '')}</strong>
          <code>${escapeHtml(`${String(entry.method || '').toUpperCase()} ${entry.path}`)}</code>
        </a>`
      })
      .join('')

    if (!items) return ''

    return `<section class="docs-view__embedded-guide">
      <div class="docs-view__embedded-guide-head">
        <p class="docs-view__section-kicker">Quick Start</p>
        <h3>推荐流程</h3>
      </div>
      <div class="docs-view__embedded-guide-steps">${items}</div>
    </section>`
  }

  function renderSections(spec, options) {
    const tags = Array.isArray(spec.tags) ? spec.tags : []
    const operationMap = new Map()
    const groupedOperations = new Map(tags.map((tag) => [tag.name, []]))

    for (const [pathKey, pathItem] of Object.entries(spec.paths || {})) {
      for (const [method, operation] of Object.entries(pathItem || {})) {
        if (!['get', 'post', 'put', 'delete', 'patch'].includes(method)) continue
        const normalizedOperation = { ...operation, method }
        operationMap.set(`${method} ${pathKey}`, normalizedOperation)
        const primaryTag =
          Array.isArray(operation.tags) && operation.tags.length > 0
            ? operation.tags[0]
            : 'external-core'
        if (!groupedOperations.has(primaryTag)) {
          groupedOperations.set(primaryTag, [])
        }
        groupedOperations
          .get(primaryTag)
          .push({ pathKey, pathItem, method, operation: normalizedOperation })
      }
    }

    const nav = tags
      .map((tag) => {
        const anchor = `section-${slugify(tag.name)}`
        const label = tag['x-title'] || tag.name
        return `<a href="#${escapeHtml(anchor)}">${escapeHtml(label)}</a>`
      })
      .join('')

    const sections = tags
      .map((tag) => {
        const operations = groupedOperations.get(tag.name) || []
        if (operations.length === 0) return ''

        const cards = operations
          .sort((left, right) => {
            const leftOrder = left.operation['x-order'] || 999
            const rightOrder = right.operation['x-order'] || 999
            if (leftOrder !== rightOrder) return leftOrder - rightOrder
            return `${left.method} ${left.pathKey}`.localeCompare(
              `${right.method} ${right.pathKey}`
            )
          })
          .map((item) =>
            renderOperationCard(
              options.serverUrl,
              item.pathKey,
              item.pathItem,
              item.method,
              item.operation,
              spec
            )
          )
          .join('')

        return `<section class="docs-view__section" id="${escapeHtml(`section-${slugify(tag.name)}`)}">
          <div class="docs-view__section-head">
            <div>
              <p class="docs-view__section-kicker">${escapeHtml(tag['x-kicker'] || 'API Group')}</p>
              <h2>${escapeHtml(tag['x-title'] || tag.name)}</h2>
              <p class="docs-view__section-intro">${escapeHtml(tag.description || '')}</p>
            </div>
            <div class="docs-view__section-count">${escapeHtml(`${operations.length} 个接口`)}</div>
          </div>
          <div class="docs-view__operations-grid">${cards}</div>
        </section>`
      })
      .join('')

    return {
      nav,
      sections,
      quickstart: renderQuickstartCards(operationMap, spec),
      embeddedQuickstart: renderEmbeddedQuickstart(operationMap, spec),
      tags,
    }
  }

  function renderDocsView(spec, rawOptions = {}) {
    const options = {
      embedded: false,
      mode: 'public',
      serverUrl:
        rawOptions.serverUrl ||
        window.location.origin ||
        spec.servers?.[0]?.url ||
        'https://mail.example.com',
      machineHref: rawOptions.machineHref || '',
      machineLabel: rawOptions.machineLabel || '',
      title: rawOptions.title || spec.info?.title || 'kemail API Docs',
      description: rawOptions.description || spec.info?.description || '',
      ...rawOptions,
    }

    const rendered = renderSections(spec, options)
    const heroActions = []
    if (options.machineHref && options.machineLabel) {
      heroActions.push(
        `<a class="docs-view__hero-link docs-view__hero-link--primary" href="${escapeHtml(options.machineHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(options.machineLabel)}</a>`
      )
    }
    rendered.nav &&
      heroActions.push(
        `<a class="docs-view__hero-link" href="#${escapeHtml(rendered.nav.includes('href="#') ? rendered.nav.match(/href="#([^"]+)/)?.[1] || '' : '')}">跳到接口分组</a>`
      )

    if (options.embedded) {
      const embeddedNav = (rendered.tags || [])
        .map((tag) => {
          const anchor = `section-${slugify(tag.name)}`
          return `<a class="docs-view__embedded-nav-link" href="#${escapeHtml(anchor)}">${escapeHtml(tag['x-title'] || tag.name)}</a>`
        })
        .join('')

      return `<div class="docs-view docs-view--embedded">
        ${embeddedNav ? `<nav class="docs-view__embedded-nav">${embeddedNav}</nav>` : ''}
        ${rendered.embeddedQuickstart}
        <div class="docs-view__embedded-sections">${rendered.sections}</div>
      </div>`
    }

    return `<div class="docs-view ${options.embedded ? 'docs-view--embedded' : 'docs-view--standalone'}">
      <header class="docs-view__hero">
        <div class="docs-view__hero-copy">
          <p class="docs-view__eyebrow">Contract-first Reference</p>
          <h1>${escapeHtml(options.title)}</h1>
          <p class="docs-view__hero-description">${escapeHtml(options.description)}</p>
          <div class="docs-view__hero-actions">${heroActions.join('')}</div>
        </div>
        <div class="docs-view__hero-meta">
          <div class="docs-view__hero-card">
            <span>Base URL</span>
            <strong>${escapeHtml(options.serverUrl)}</strong>
          </div>
          <div class="docs-view__hero-card">
            <span>模式</span>
            <strong>${escapeHtml(options.mode === 'admin' ? '内部接口' : '公开接口')}</strong>
          </div>
          <div class="docs-view__hero-card">
            <span>版本</span>
            <strong>${escapeHtml(spec.info?.version || '')}</strong>
          </div>
        </div>
      </header>
      <div class="docs-view__layout">
        <aside class="docs-view__sidebar">
          <div class="docs-view__sidebar-card">
            <p class="docs-view__sidebar-title">快速导航</p>
            <nav>${rendered.nav || '<span class="docs-view__sidebar-empty">暂无分组</span>'}</nav>
          </div>
        </aside>
        <div class="docs-view__content">
          <section class="docs-view__section docs-view__section--overview">
            <div class="docs-view__section-head">
              <div>
                <p class="docs-view__section-kicker">Overview</p>
                <h2>接入前先看这 3 件事</h2>
              </div>
            </div>
            <div class="docs-view__overview-grid">${renderOverviewCards(spec, options)}</div>
          </section>
          ${rendered.quickstart}
          ${rendered.sections}
        </div>
      </div>
    </div>`
  }

  function bindCopyButtons(root) {
    root.querySelectorAll('.docs-view__copy-btn').forEach((button) => {
      const label = button.dataset.copyLabel
      let timer
      let attempt = 0
      button.addEventListener('click', async () => {
        const current = ++attempt
        window.clearTimeout(timer)
        const text = button.parentElement.querySelector('code').textContent
        let feedback = '已复制'
        try {
          await navigator.clipboard.writeText(text)
        } catch (_) {
          feedback = '复制失败'
        }
        if (current !== attempt || !button.isConnected) return
        button.textContent = feedback
        timer = window.setTimeout(() => { button.textContent = label }, 1500)
      })
    })
  }

  function bindCodeExamples(root, spec) {
    root.querySelectorAll('.docs-view__code-examples').forEach((group) => {
      const { path, method, url } = group.dataset
      const operation = spec.paths[path][method.toLowerCase()]
      const scenarios = readMediaExamples(operation.requestBody?.content?.['application/json'])
      const scenario = group.querySelector('.docs-view__scenario select')
      const responseOutput = group.closest('article').querySelector('.docs-view__response-output')
      const success = getSuccessResponse(operation)
      const responseExamples = readMediaExamples(success?.[1]?.content?.['application/json'])
      const output = group.querySelector('.docs-view__code-output')
      const tabs = [...group.querySelectorAll('.docs-view__code-tab')]
      let language = 0

      function update() {
        const { build, copyLabel } = exampleLanguages[language]
        const example = scenarios[scenario?.selectedIndex ?? 0]
        output.innerHTML = renderCodeBlock(build(method, url, example?.value, example?.headers, example?.timeout), copyLabel)
        bindCopyButtons(output)
      }

      scenario?.addEventListener('change', () => {
        update()
        const key = scenarios[scenario.selectedIndex]?.key
        const response = responseExamples.find((item) => item.key === key) || responseExamples[0]
        if (responseOutput && response) {
          responseOutput.innerHTML = renderCodeBlock(prettyJson(response.value), '复制返回')
          bindCopyButtons(responseOutput)
        }
      })
      tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => {
          language = index
          tabs.forEach((item) => {
            const active = item === tab
            item.classList.toggle('is-active', active)
            item.setAttribute('aria-pressed', String(active))
          })
          update()
        })
      })
    })
  }

  function renderInto(root, spec, options = {}) {
    if (!root) return
    root.innerHTML = renderDocsView(spec, options)
    bindCodeExamples(root, spec)
    bindCopyButtons(root)
  }

  async function loadJson(url) {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
    })

    const text = await response.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch (_) {
      throw new Error('文档规格不是合法 JSON')
    }

    if (!response.ok) {
      throw new Error((data && data.error) || `HTTP ${response.status}`)
    }

    return data || {}
  }

  function renderState(root, title, description) {
    root.innerHTML = `<section class="docs-view docs-view--standalone">
      <div class="docs-view__state">
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(description)}</p>
      </div>
    </section>`
  }

  async function mountStandaloneDocs() {
    const root = document.getElementById('docs-root')
    const bootstrapNode = document.getElementById('kemail-docs-bootstrap')
    if (!root || !bootstrapNode) return

    let bootstrap = null
    try {
      bootstrap = JSON.parse(bootstrapNode.textContent || '{}')
    } catch (_) {
      renderState(root, '文档加载失败', '启动配置不是合法 JSON')
      return
    }

    renderState(root, '加载文档中...', '正在准备当前页面的接口文档。')

    try {
      const spec = bootstrap.spec || (bootstrap.specUrl ? await loadJson(bootstrap.specUrl) : null)
      if (!spec) {
        throw new Error('缺少文档规格数据源')
      }

      renderInto(root, spec, {
        embedded: false,
        mode: bootstrap.mode || 'public',
        title: bootstrap.title || spec.info?.title || 'kemail API Docs',
        description: bootstrap.description || spec.info?.description || '',
        machineHref: bootstrap.machineHref || '',
        machineLabel: bootstrap.machineLabel || '',
        serverUrl: window.location.origin,
      })
    } catch (error) {
      renderState(root, '文档加载失败', error instanceof Error ? error.message : '未知错误')
    }
  }

  window.KemailDocsView = {
    renderInto,
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountStandaloneDocs, { once: true })
  } else {
    mountStandaloneDocs()
  }
})()
