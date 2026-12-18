import { useCallback, useEffect, useState } from 'react'
import { listAccounts, type Settings } from '../api/resend'
import { usePageRead } from './usePageRead'

export function useSendingDomains(token?: string) {
  const { begin, cancel } = usePageRead(token)
  const [domains, setDomains] = useState<string[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')

  const replace = useCallback(({ accounts, domains }: Settings) => {
    cancel()
    const bound = new Set(accounts.flatMap(a => a.domains))
    setDomains(domains.filter(d => bound.has(d)))
    setState('ready')
  }, [cancel])

  const refresh = useCallback(() => {
    const signal = begin()
    setState('loading')
    if (!token) { setDomains([]); return }
    listAccounts(token, signal).then(data => {
      if (!signal.aborted) replace(data)
    }).catch(() => {
      if (!signal.aborted) { setDomains([]); setState('error') }
    })
  }, [token, begin, replace])

  useEffect(refresh, [refresh])
  return { domains, state, refresh, replace }
}

export type SendingDomains = ReturnType<typeof useSendingDomains>
