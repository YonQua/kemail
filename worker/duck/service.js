import { DuckError } from './upstream.js'

const fail = (code, operation) => { throw new DuckError(code, operation) }
const requireInput = condition => { if (!condition) fail('INVALID_INPUT') }
function address(value, upstream = false) {
  requireInput(typeof value === 'string')
  const normalized = value.trim().toLowerCase()
  const full = upstream && !normalized.includes('@') ? normalized + '@duck.com' : normalized
  requireInput(/^[a-z0-9_-]+@duck\.com$/.test(full))
  return full
}
function accountView(row) {
  const { credential, eligible, ...safe } = row
  if (eligible !== undefined) {
    safe.remaining_today = Math.max(0, row.daily_limit - row.occupied_today)
    safe.can_issue = Boolean(eligible && safe.remaining_today)
  }
  return { ...safe, duck_address: safe.address, enabled: Boolean(safe.enabled) }
}
const ISSUE_WINDOW_MS = 40000
const MAX_ATTEMPTS = 8

const staleBefore = () => new Date(Date.now() - 60000).toISOString()
const stale = (row, cutoff = staleBefore()) => row.created_at <= cutoff

function operationView(row, cutoff = staleBefore()) {
  const { id, owner, credential, ...fields } = row
  if (row.status === 'pending' && stale(row, cutoff)) fields.status = 'unknown'
  return { operation_id: id, duck_address: owner, ...fields }
}
const result = row => ({ operation_id: row.id, duck_address: row.owner, mailbox: { address: row.address } })

export function createDuckService({ store, upstream, loadCodec, summarize }) {
  async function find(owner) {
    return await store.account(owner) ?? fail('ACCOUNT_NOT_FOUND')
  }

  async function validate(owner, token) {
    const response = await upstream.check(owner.split('@')[0], token)
    if (typeof response?.valid !== 'boolean') fail('UPSTREAM_ERROR')
    return response.valid
  }

  function replay(row, selection) {
    if (row.selection !== selection) fail('OPERATION_CONFLICT')
    if (row.status === 'succeeded') return result(row)
    const operation = operationView(row)
    if (operation.status === 'failed') fail(row.code, operation)
    if (operation.status === 'pending') fail('OPERATION_CONFLICT', operation)
    fail('RESULT_UNKNOWN', operation)
  }

  async function issueAlias(input) {
    const selection = input.duck_address === undefined ? null : address(input.duck_address)
    const key = input.request_id ?? null
    requireInput(key === null || (typeof key === 'string' && key.trim().length > 0 && key.length <= 256))
    const existing = key === null ? null : await store.byRequestId(key)
    if (existing) return replay(existing, selection)
    const credentials = await loadCodec()
    const { claim, prior, eligible, cooling } = await store.claim(selection, key)
    if (!claim) {
      if (prior) return replay(prior, selection)
      if (selection) await find(selection)
      if (cooling) fail('UPSTREAM_RATE_LIMITED')
      fail(eligible ? 'DAILY_LIMIT_REACHED' : 'NO_ELIGIBLE_ACCOUNT')
    }

    const attempted = []
    const deadline = Date.parse(claim.created_at) + ISSUE_WINDOW_MS
    let current = claim
    let lastRejected

    for (;;) {
      const outcome = await requestAlias(current, credentials, deadline)
      if (outcome.kind !== 'rejected') {
        const previous = outcome.kind === 'unsent' ? lastRejected : undefined
        const saved = await persistIssue(current, () => store.finish(current, outcome, previous))
        return replay(saved, selection)
      }

      attempted.push(current.owner)
      const maySwitch = !selection && attempted.length < MAX_ATTEMPTS
      const next = await persistIssue(current, () =>
        store.afterRejection(current, outcome, attempted, maySwitch, new Date(deadline).toISOString()))
      if (next.status !== 'pending') return replay(next, selection)
      lastRejected = { owner: current.owner, day: current.day, code: outcome.code }
      current = next
    }
  }

  async function persistIssue(claim, write) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const saved = await write().catch(() => null)
      if (saved) return saved
    }
    const observed = await store.readClaim(claim.id).catch(() => null)
    if (observed && (observed.status !== 'pending' || observed.owner !== claim.owner)) return observed
    fail('PERSISTENCE_FAILED', operationView(observed ?? claim))
  }

  async function requestAlias(claim, codec, deadline) {
    let token
    try {
      token = await codec.decode(JSON.parse(claim.credential), claim.owner, 'DUCK_TOKEN')
    } catch {
      return { kind: 'unsent', code: 'PERSISTENCE_FAILED' }
    }

    const remaining = deadline - Date.now()
    if (remaining <= 0) return { kind: 'unsent', code: 'PERSISTENCE_FAILED' }
    try {
      const issued = address((await upstream.issue(token, claim.id, Math.min(10000, remaining)))?.address, true)
      return { kind: 'issued', address: issued }
    } catch (error) {
      if (error.code === 'INVALID_INPUT') console.warn('[Duck issue] Missing or invalid alias in success response', { operationId: claim.id })
      if (error.code === 'TOKEN_INVALID' || error.code === 'UPSTREAM_RATE_LIMITED') {
        return { kind: 'rejected', code: error.code, dailyLimit: error.dailyLimit === true }
      }
      return { kind: 'unknown' }
    }
  }

  async function aliasState(input, write) {
    const owner = address(input.duck_address)
    requireInput(typeof input.operation_id === 'string' && input.operation_id)
    if (write) requireInput(typeof input.active === 'boolean')
    const record = await store.byId(input.operation_id)
    if (!record || record.owner !== owner || !record.address || !['imported', 'succeeded'].includes(record.status)) {
      fail('ALIAS_NOT_FOUND')
    }
    const account = await find(owner)
    if (!account.credential || account.removed_at || account.token_status === 'invalid') fail('TOKEN_INVALID')
    const alias = address(record.address)
    if (alias === owner) fail('ALIAS_NOT_FOUND')
    const local = alias.split('@')[0]
    const credential = await (await loadCodec()).decode(JSON.parse(account.credential), owner, 'DUCK_TOKEN')
    const request = write ? upstream.setAliasActive(credential, local, input.active)
      : upstream.aliasStatus(credential, local)
    const reply = await request.catch(async error => {
      if (error.code === 'TOKEN_INVALID') await store.check(owner, account.credential, false).catch(() => null)
      throw error
    })
    if (typeof reply?.active !== 'boolean') fail(write ? 'RESULT_UNKNOWN' : 'UPSTREAM_ERROR')
    return { address: alias, active: reply.active }
  }

  const actions = {
    getAliasStatus: input => aliasState(input, false),
    setAliasActive: input => aliasState(input, true),
    issueAlias,
    async listAccounts() {
      return { accounts: (await store.listAccounts()).map(accountView) }
    },
    async saveAccount(input) {
      const owner = address(input.duck_address)
      const old = await store.account(owner)
      const restore = input.restore === true
      requireInput(input.restore === undefined || typeof input.restore === 'boolean')
      if (Boolean(old?.removed_at) !== restore) fail('OPERATION_CONFLICT')
      if (old) requireInput(Number.isSafeInteger(input.revision) && input.revision > 0)
      if (old && input.revision !== old.revision) fail('OPERATION_CONFLICT')
      const token = input.DUCK_TOKEN
      requireInput(token === undefined || (typeof token === 'string' && token.trim() && token.length <= 4096))
      requireInput(input.enabled === undefined || typeof input.enabled === 'boolean')
      requireInput(input.daily_limit === undefined || (Number.isSafeInteger(input.daily_limit) && input.daily_limit >= 0))
      if (!old || restore) requireInput(token !== undefined)
      let credential = null
      if (token !== undefined) {
        const codec = await loadCodec()
        if (!await validate(owner, token)) fail('TOKEN_INVALID')
        credential = JSON.stringify(await codec.encode(token, owner, 'DUCK_TOKEN'))
      }
      const enabled = restore ? 0 : Number(input.enabled ?? old?.enabled ?? false)
      const limit = input.daily_limit ?? old?.daily_limit ?? 30
      const saved = await store.save(owner, old, credential, enabled, limit, restore)
      if (!saved) fail('OPERATION_CONFLICT')
      return { account: accountView(saved) }
    },
    async checkToken(input) {
      const owner = address(input.duck_address)
      const row = await find(owner)
      if (!row.credential || row.removed_at) fail('TOKEN_INVALID')
      const valid = await validate(owner, await (await loadCodec()).decode(JSON.parse(row.credential), owner, 'DUCK_TOKEN')).catch(error => {
        if (error.code === 'TOKEN_INVALID') return false
        throw error
      })
      const saved = await store.check(owner, row.credential, valid)
      if (!saved) fail('OPERATION_CONFLICT')
      return { account: accountView(saved) }
    },
    async removeAccount(input) {
      const owner = address(input.duck_address)
      await find(owner)
      requireInput(Number.isSafeInteger(input.revision) && input.revision > 0)
      const saved = await store.remove(owner, input.revision)
      if (!saved) fail('OPERATION_CONFLICT')
      return { account: accountView(saved) }
    },
    async listHistory(input) {
      const { view, status, query = '' } = input
      requireInput(view === undefined || ['aliases', 'log', 'review', 'all'].includes(view))
      requireInput(status === undefined || ['imported', 'succeeded', 'failed', 'pending', 'unknown', 'unrecoverable'].includes(status))
      requireInput(typeof query === 'string' && query.length <= 256)
      const owner = view && input.duck_address === undefined ? null : address(input.duck_address)
      if (owner) await find(owner)
      const day = input.day ?? null
      const cursor = input.cursor ?? null
      if (day !== null) {
        requireInput(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))
        const date = new Date(day)
        requireInput(Number.isFinite(+date) && date.toISOString().slice(0, 10) === day)
      }
      const [time, id, extra] = typeof cursor === 'string' ? cursor.split('|') : []
      requireInput(cursor === null || (Number.isFinite(Date.parse(time)) &&
        new Date(time).toISOString() === time && Boolean(id) && extra === undefined))
      const cutoff = staleBefore()
      const rows = await store.history({ owner, day, time, id, view, status, cutoff, query: query.trim().toLowerCase() })
      const page = rows.slice(0, 50)
      const last = page.at(-1)
      const history = page.map(row => operationView(row, cutoff))
      if (view === 'aliases' || view === 'all') {
        const aliases = history.filter(item => item.address)
        const summaries = await summarize(aliases.map(item => item.address))
        for (const item of aliases) {
          Object.assign(item, summaries.get(item.address) ?? { unread_count: 0, last_received_at: null })
        }
      }
      return { history, next_cursor: rows.length > 50 ? last.created_at + '|' + last.id : null }
    },
    async getOperation(input) {
      requireInput(typeof input.operation_id === 'string' && input.operation_id)
      const row = await store.byId(input.operation_id)
      if (!row) fail('OPERATION_CONFLICT')
      return { operation: operationView(row) }
    },
    async reconcileOperation(input) {
      requireInput(typeof input.operation_id === 'string' && typeof input.evidence_ref === 'string' && input.evidence_ref.trim() && input.evidence_ref.length <= 1000)
      requireInput(['succeeded', 'failed', 'unrecoverable'].includes(input.outcome))
      const alias = input.outcome === 'succeeded' ? address(input.address) : null
      const row = await store.byId(input.operation_id)
      if (!row) fail('OPERATION_CONFLICT')
      if (row.evidence_ref && row.status === input.outcome && row.address === alias) return { operation: operationView(row) }
      if (row.status !== 'unknown' && !(row.status === 'pending' && stale(row))) fail('OPERATION_CONFLICT')
      const saved = await store.settle(row.id, row.status, input.outcome, {
        address: alias, code: input.outcome === 'failed' ? 'UPSTREAM_ERROR' : null, evidence: input.evidence_ref,
      })
      if (!saved) fail('OPERATION_CONFLICT')
      return { operation: operationView(saved) }
    },
  }
  return async (name, input) => {
    requireInput(Object.hasOwn(actions, name) && input && typeof input === 'object' && !Array.isArray(input))
    return { ok: true, ...await actions[name](input) }
  }
}
