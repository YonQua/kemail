import { createSessionState } from './session.js'
import { createInboxState } from './inbox/index.js'
import { createDomainsState } from './domains/index.js'
import { createGovernanceState } from './governance/index.js'
import { createAnalysisState } from './analysis/index.js'
import { createDocsState } from './docs.js'

export function createMailAppState() {
  const app = {}
  const features = [
    createSessionState(),
    createInboxState(),
    createDomainsState(),
    createGovernanceState(),
    createAnalysisState(),
    createDocsState(),
  ]
  for (const feature of features) {
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(feature))) {
      if (Object.hasOwn(app, key)) throw new Error(`Duplicate mail app binding: ${key}`)
      Object.defineProperty(app, key, descriptor)
    }
  }
  return app
}

export async function startManage(alpinePath) {
  document.addEventListener('alpine:init', () => {
    window.Alpine.data('mailApp', createMailAppState)
  }, { once: true })
  await import(alpinePath)
}
