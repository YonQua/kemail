import { AccountEditor } from './AccountEditor'
import { DomainList } from './DomainList'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { formatDateShort } from '../../api/client'
import {
  disableAccount,
  changeDomain,
  syncAccounts,
  listAccounts,
  removeAccount,
  resendError,
  type Account,
  type Settings,
} from '../../api/resend'
import { ConfirmDialog, PageSkeleton, useConfirmDialog } from '../../components/ui'
import { usePageRead } from '../../hooks/usePageRead'
import './sending.css'

interface Props {
  visible: boolean
  domainsChanged: (data?: Settings) => void
  token: string
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function SendingPage({ visible, domainsChanged, token, onNotify }: Props) {
  const [settings, setSettings] = useState<Settings>()
  const [editing, setEditing] = useState<Account | null>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const { confirm, dialogProps } = useConfirmDialog()
  const { begin: beginRead } = usePageRead()
  const [target, setTarget] = useState('')
  const [choice, setChoice] = useState('')
  const [issue, setIssue] = useState({ domain: '', text: '' })
  const checks = useRef(0)
  const changed = useRef(domainsChanged)
  changed.current = domainsChanged
  const refresh = useCallback(
    async (sync = true) => {
      const signal = beginRead()
      if (signal.aborted) return changed.current()
      setLoading(true)
      setError('')
      try {
        const data = sync ? await syncAccounts(token, signal) : await listAccounts(token, signal, true)
        if (!signal.aborted) {
          setSettings(data)
          changed.current(data)
        }
      } catch (e) {
        if (signal.aborted) return
        setError(resendError(e))
        if (sync) {
          const local = await listAccounts(token, signal, true).catch(() => undefined)
          if (local && !signal.aborted) { setSettings(local); changed.current(local) }
        }
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [beginRead, token],
  )
  useEffect(() => {
    void refresh()
  }, [refresh])
  const accounts = settings?.accounts ?? []
  const active = accounts.filter((a) => a.enabled)
  const pending = active.some((a) => Object.values(a.inventory).some((r) => r.status === 'pending'))
  useEffect(() => {
    if (!visible || !pending || loading || target || editing !== undefined || error || checks.current >= 12) return
    const timer = setTimeout(() => {
      checks.current++
      void refresh()
    }, 10000)
    return () => clearTimeout(timer)
  }, [visible, pending, loading, target, editing, error, refresh, settings])

  async function act(account: Account, domain: string, paused?: boolean) {
    setTarget(domain)
    setIssue({ domain: '', text: '' })
    checks.current = 0
    try {
      const result = await changeDomain(token, account, domain, paused)
      if (result.conflict) setIssue({ domain, text: result.conflict + ' 存在冲突，未覆盖。' })
    } catch (e) {
      setIssue({ domain, text: resendError(e) })
    } finally {
      await refresh(false)
      setTarget('')
    }
  }

  async function disable(account: Account) {
    try {
      await disableAccount(token, account)
      onNotify('账号已停用，保留原有域名绑定', 'success')
    } catch (e) {
      onNotify(resendError(e))
    }
    await refresh(false)
  }

  function remove(account: Account) {
    confirm({
      title: '移除 Resend 账号',
      description: `移除「${account.name}」会删除本地保存的 Key，解除 ${account.owned.length} 个域名的绑定。Resend 上的 Key 和收信配置保持不变。`,
      confirmLabel: '移除',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await removeAccount(token, account)
          onNotify('已移除账号', 'success')
        } catch (e) {
          onNotify(resendError(e))
        }
        await refresh()
      },
    })
  }

  return (
    <div className="page-scroll">
      <div className="page-container">
        <header className="page-header">
          <div>
            <h2>发信设置</h2>
            <p>已验证的池内域名自动绑定。暂停发信不影响收信。</p>
          </div>
          <div className="page-actions">
            <button
              className="btn btn-ghost"
              disabled={loading || !!target}
              onClick={() => {
                checks.current = 0
                void refresh()
              }}
            >
              <RefreshCw size={14} className={loading ? 'ui-spin' : ''} />
              刷新
            </button>
            <button
              className="btn btn-primary"
              disabled={!settings || loading || !!target}
              onClick={() => setEditing(null)}
            >
              <Plus size={15} />
              新增账号
            </button>
          </div>
        </header>
        {error && <div role="alert">{error}</div>}
        {!settings && loading && <PageSkeleton />}
        {settings && (
          <section className="card">
            <h3 className="card-title">
              Resend 账号（{accounts.length}） · 可发信 {active.reduce((n, a) => n + a.domains.length, 0)} 个域名
            </h3>
            {!accounts.length && <p>请先添加 Resend 账号。</p>}
            {accounts.map((account) => (
              <article className="sending-row" key={account.id}>
                <div>
                  <strong>{account.name}</strong> · {account.enabled ? '已启用' : '已停用'}
                  <div className="sending-note">
                    Key ••••{account.key_suffix} ·{' '}
                    {account.synced_at ? '同步于 ' + formatDateShort(account.synced_at) : '尚未同步'}
                  </div>
                  {account.sync_error && (
                    <div role="alert" className="domain-issue">
                      {account.enabled ? '同步失败，保留上次结果' : '权限失效，请检查 Key'} · {account.sync_error}
                    </div>
                  )}
                </div>
                <div className="sending-domains">
                  <small>
                    登记 {Object.keys(account.inventory).length} · 可发信 {account.domains.length}
                  </small>
                </div>
                <div className="page-actions">
                  {account.enabled && (
                    <button
                      className="btn btn-sm"
                      disabled={loading || !!target}
                      onClick={() => void disable(account)}
                    >
                      停用
                    </button>
                  )}
                  <button
                    className="btn btn-sm"
                    disabled={loading || !!target}
                    onClick={() => setEditing(account)}
                  >
                    编辑账号
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    disabled={loading || !!target}
                    onClick={() => remove(account)}
                  >
                    移除
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}
        {settings && <DomainList settings={settings} choice={choice} setChoice={setChoice}
          target={target} loading={loading} pending={pending} attempts={checks.current} issue={issue} act={act} />}
        {editing !== undefined && (
          <AccountEditor
            token={token}
            account={editing}
            close={() => setEditing(undefined)}
            saved={() => {
              setEditing(undefined)
              void refresh(false)
            }}
          />
        )}
        <ConfirmDialog {...dialogProps} />
      </div>
    </div>
  )
}
