import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'
import { createMailbox, listIssuableDomains } from '../../api/domains'

interface Props {
  token: string
  busy: boolean
  setBusy: (busy: boolean) => void
  issued: boolean
  onIssued: (address: string) => void
  manage?: () => void
}

export function DomainOptions({ token, busy, setBusy, issued, onIssued, manage }: Props) {
  const [domains, setDomains] = useState<string[] | null>()
  const [domain, setDomain] = useState('')
  const [error, setError] = useState('')
  const [version, reload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    listIssuableDomains(token, signal).then(data => {
      if (!signal.aborted) setDomains(data.domains)
    }).catch(() => {
      if (!signal.aborted) setDomains(null)
    })
    return () => controller.abort()
  }, [token, version])

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const { mailbox } = await createMailbox(token, domain)
      if (!mailbox?.address) throw new Error('未返回邮箱地址')
      onIssued(mailbox.address)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDomains(undefined)
        setDomain('')
        setError('域名已不可用，请重新选择')
        reload(v => v + 1)
      } else setError('生成失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <label>收件域名
      <select className="select" value={domain} disabled={!domains?.length || busy}
        onChange={e => { setDomain(e.target.value); setError('') }}>
        <option value="">{domains === null ? '加载失败' : !domains ? '加载域名中…' : domains.length ? '随机选择可用域名' : '暂无可用域名'}</option>
        {domains?.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    {domains === null ? <div role="alert">无法加载收件域名 <button className="btn btn-sm" onClick={() => {
      setDomains(undefined)
      reload(v => v + 1)
    }}>刷新</button></div> : error && <div role="alert">{error}</div>}
    {domains?.length === 0
      ? <small>请先启用收件域名。{manage && <button className="btn btn-sm" onClick={manage}>域名管理</button>}</small>
      : <small>系统自动生成随机前缀，不会创建独立邮箱账号。</small>}
    <button className="btn btn-primary" disabled={busy || !domains?.length} onClick={generate}>
      {busy ? '生成中…' : issued ? '再生成一个' : '生成域名地址'}
    </button>
  </>
}
