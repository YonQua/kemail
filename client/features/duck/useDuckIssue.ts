import { useCallback, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import { duckApi, duckError, issueDuckMailbox, shouldRetryDuckIssue, type DuckIssue } from '../../api/duck'

type Attempt = { id: string; owner: string }

const DUCK_ATTEMPT_KEY = 'kemail.duck.pending-issue'

function clearDuckAttempt(id?: string) {
  try {
    if (id === undefined || readAttempt()?.id === id) sessionStorage.removeItem(DUCK_ATTEMPT_KEY)
  } catch { /* storage unavailable */ }
}

function readAttempt(): Attempt | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(DUCK_ATTEMPT_KEY) || 'null')
    return typeof item?.id === 'string' && typeof item?.owner === 'string' ? item : null
  } catch { return null }
}

export function useDuckIssue(token: string | undefined, canAdmin: boolean, onNotify: (message: string, tone?: 'success' | 'error') => void) {
  const [request, setRequest] = useState(() => ({ attempt: readAttempt(), busy: false }))
  const current = useRef(request)

  const updateRequest = useCallback((attempt: Attempt | null, busy: boolean) => {
    current.current = { attempt, busy }
    setRequest(current.current)
  }, [])
  const [issued, setIssued] = useState<Pick<DuckIssue, 'mailbox'> & { duck_address?: string }>()
  const [version, setVersion] = useState(0)

  const reset = useCallback(() => {
    clearDuckAttempt()
    updateRequest(null, false)
    setIssued(undefined)
  }, [updateRequest])

  async function issue(owner = '') {
    if (!token || current.current.busy) return
    const prior = current.current.attempt
    const attempt = prior ?? { id: crypto.randomUUID(), owner }
    const { id } = attempt
    updateRequest(attempt, true)
    const started = current.current
    let next: Attempt | null = null
    setIssued(undefined)
    try { sessionStorage.setItem(DUCK_ATTEMPT_KEY, JSON.stringify(attempt)) } catch { /* storage unavailable */ }
    try {
      const result = canAdmin
        ? await duckApi(token).issue(id, attempt.owner || undefined)
        : await issueDuckMailbox(token, id)
      if (current.current !== started) return
      if (typeof result.mailbox?.address !== 'string') throw new Error('Missing issued address')
      setIssued(result)
      clearDuckAttempt(id)
      onNotify('Duck 别名已生成', 'success')
    } catch (error) {
      if (current.current !== started) return
      const lostResponse = shouldRetryDuckIssue(error, Boolean(prior))
      if (!lostResponse) clearDuckAttempt(id)
      next = lostResponse ? attempt : null
      onNotify(error instanceof ApiError && error.status === 429 && error.retryAfterSeconds > 0
        ? `请求过于频繁，请等待 ${error.retryAfterSeconds} 秒后再试。`
        : error instanceof ApiError && error.code === 'OPERATION_CONFLICT'
        ? '这笔申请正在处理或已有记录，请联系管理员核对生成日志。' : duckError(error))
    } finally {
      if (current.current === started) {
        updateRequest(next, false)
        setVersion(v => v + 1)
      }
    }
  }

  return { ...request, issued, version, issue, reset }
}

export type DuckIssueSession = ReturnType<typeof useDuckIssue>
