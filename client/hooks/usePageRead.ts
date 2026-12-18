import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

// A write can finish after navigation and try to refresh its former page.
export function usePageRead(key?: string | number) {
  const current = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      current.current?.abort()
    }
  }, [key])

  const cancel = useCallback(() => current.current?.abort(), [])
  const begin = useCallback(() => {
    if (!mounted.current) return AbortSignal.abort()
    cancel()
    current.current = new AbortController()
    return current.current.signal
  }, [cancel])
  return { begin, cancel }
}

// A completed write should refresh whichever instance is now mounted.
export function usePageReload(events: EventTarget, load: () => Promise<void>) {
  useEffect(() => {
    const reload = () => void load()
    events.addEventListener('invalidate', reload)
    reload()
    return () => events.removeEventListener('invalidate', reload)
  }, [events, load])

  return () => events.dispatchEvent(new Event('invalidate'))
}
