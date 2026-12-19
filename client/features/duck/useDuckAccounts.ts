import { usePageRead } from '../../hooks/usePageRead'
import { ApiError } from '../../api/client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { duckApi, duckError, type AccountUsage } from '../../api/duck'

export function useDuckAccounts(token: string | undefined, visible: boolean, version: number) {
  const { begin: beginRead } = usePageRead(token)
  const api = useMemo(() => token ? duckApi(token) : null, [token])
  const [accounts, setAccounts] = useState<AccountUsage[]>()
  const [loading, setLoading] = useState(true)
  const accountStatus = accounts ? 'ready' : loading ? 'loading' : 'unavailable'
  const [error, setError] = useState('')
  const refreshAccounts = useCallback(async () => {
    if (!api) return
    const signal = beginRead()
    if (signal.aborted) return
    setLoading(true)
    try {
      const data = await api.accounts(signal)
      if (signal.aborted) return
      setAccounts(data.accounts)
      setError('')
    } catch (e) {
      if (!signal.aborted) {
        setError(e instanceof ApiError && e.code === 'PERSISTENCE_FAILED' ? '请重试' : duckError(e))
      }
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [api, beginRead])
  useEffect(() => {
    if (!visible) return
    const now = Date.now()
    const midnight = new Date(now)
    midnight.setUTCHours(24, 0, 0, 0)
    const expires = Math.min(+midnight, ...(accounts ?? [])
      .filter(account => !account.removed_at && account.enabled && account.token_status === 'valid')
      .map(account => Date.parse(account.rate_limited_until ?? ''))
      .filter(time => time > now))
    const timer = setTimeout(() => void refreshAccounts(), expires - now + 50)
    return () => clearTimeout(timer)
  }, [visible, accounts, refreshAccounts])
  useEffect(() => {
    setAccounts(undefined)
    setError('')
    setLoading(true)
  }, [token])
  useEffect(() => { if (visible) void refreshAccounts() }, [visible, refreshAccounts, version])
  return { accounts: accounts ?? [], loading, error, accountStatus, refreshAccounts }
}

export type DuckAccounts = ReturnType<typeof useDuckAccounts>
