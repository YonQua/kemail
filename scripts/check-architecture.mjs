import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()

function walkFiles(dir, extensions) {
  const results = []
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry)
    const stat = statSync(fullPath)
    if (stat.isDirectory()) {
      results.push(...walkFiles(fullPath, extensions))
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      results.push(fullPath)
    }
  }
  return results
}

const violations = []

// Rule 1: Frontend UI & Hooks must go through client/api/* services, never call apiFetch directly.
const frontendCheckedDirs = [
  join(ROOT, 'client/features'),
  join(ROOT, 'client/hooks'),
  join(ROOT, 'client/components'),
]
for (const dir of frontendCheckedDirs) {
  for (const file of walkFiles(dir, ['.ts', '.tsx'])) {
    const content = readFileSync(file, 'utf8')
    if (/\bapiFetch\b/.test(content)) {
      violations.push(
        `[Frontend Layer] ${relative(ROOT, file)} must not reference apiFetch directly; use client/api/* service functions.`
      )
    }
  }
}

// Rule 2: Backend non-analysis domains must go through worker/analysis/service.js facade.
const backendNonAnalysisDirs = [
  join(ROOT, 'worker/mail'),
  join(ROOT, 'worker/messages'),
  join(ROOT, 'worker/governance'),
  join(ROOT, 'worker/domains'),
]
for (const dir of backendNonAnalysisDirs) {
  for (const file of walkFiles(dir, ['.js'])) {
    const content = readFileSync(file, 'utf8')
    if (/from\s+['"]\.\.\/analysis\/(store|cache)\.js['"]/.test(content)) {
      violations.push(
        `[Backend Boundary] ${relative(ROOT, file)} must not import analysis/store.js or analysis/cache.js directly; use worker/analysis/service.js.`
      )
    }
  }
}

// Rule 3: worker/messages/tags.js is a thin HTTP adapter and must not execute SQL directly.
const tagsHttpFile = join(ROOT, 'worker/messages/tags.js')
if (/\benv\.DB\b/.test(readFileSync(tagsHttpFile, 'utf8'))) {
  violations.push(
    `[Backend Layer] worker/messages/tags.js must not access env.DB directly; use worker/messages/tags-store.js.`
  )
}

if (violations.length > 0) {
  console.error('Architecture boundary check failed:')
  for (const v of violations) console.error(`  - ${v}`)
  process.exit(1)
}

console.log('Architecture boundary check passed (frontend service layer + backend domain facades).')
