// Only caller-defined operation labels and bounded metadata belong in Worker logs.
const ERROR_TYPES = new Set(['Error', 'TypeError', 'SyntaxError', 'RangeError', 'AbortError', 'TimeoutError'])
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
const COUNT_FIELDS = ['days', 'limit', 'autoCleanDays', 'deletedCount', 'batchSize']

export function logError(scope, error, context = {}) {
  const type = error instanceof Error && ERROR_TYPES.has(error.name) ? error.name : 'Error'
  const details = { type }
  if (METHODS.has(context.method)) details.method = context.method
  for (const key of COUNT_FIELDS) {
    if (Number.isSafeInteger(context[key]) && context[key] >= 0) details[key] = context[key]
  }
  console.error(`[${scope}]`, details)
}
