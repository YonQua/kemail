import { usePageRead } from '../../hooks/usePageRead'
import { ApiError } from '../../api/client'
import type { DuckIssueSession } from './useDuckIssue'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AtSign, Plus, RefreshCw } from 'lucide-react'
import { duckApi, duckError, type AccountUsage, type DuckApi, type DuckOperation, type HistoryQuery } from '../../api/duck'
import { EmptyState, PageSkeleton, SearchInput } from '../../components/ui'
import { useInboxSync } from '../../hooks/useInboxSync'
import type { PushStatus } from '../../hooks/useInboxPush'
import { DuckQuickIssue } from './DuckQuickIssue'
import { DuckAccountList } from './DuckAccountList'
import { DuckAccountDialog } from './DuckAccountDialog'
import { DuckAliasList } from './DuckAliasList'
import { DuckOperationList } from './DuckOperationList'
import { DuckOperationDialog, statusLabels } from './DuckOperationDialog'
import './duck.css'

interface Props {
  visible: boolean
  token: string
  issuance: DuckIssueSession
  dirtyVersion: number
  onPushStatusChange: (status: PushStatus) => void
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

const tabs = ['我的别名', '账号管理'] as const
type View = 'aliases' | 'accounts' | 'log' | 'review'

export function DuckPage({ canAdmin, ...props }: Props & { canAdmin: boolean }) {
  if (canAdmin) return <DuckAdminPage {...props} />
  return <div className="page-scroll">
    <div className="page-container duck-page">
      <DuckQuickIssue issuance={props.issuance} onOpenInboxForAddress={props.onOpenInboxForAddress}
        onNotify={props.onNotify} />
    </div>
  </div>
}

function DuckAdminPage({ visible, token, issuance, dirtyVersion, onPushStatusChange, onOpenInboxForAddress, onNotify }: Props) {
  const { begin: beginRead } = usePageRead()
  const api = useMemo(() => duckApi(token), [token])
  const [accounts, setAccounts] = useState<AccountUsage[]>([])
  const [view, setView] = useState<View>('aliases')
  const tab = view === 'aliases' ? '我的别名' : '账号管理'
  const [owner, setOwner] = useState('')
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const accountStatus = accountsLoaded ? 'ready' : loading ? 'loading' : 'unavailable'
  const [error, setError] = useState('')
  const [editor, setEditor] = useState<AccountUsage | null>()
  const [operation, setOperation] = useState('')
  const [version, setVersion] = useState(0)
  const refreshAccounts = useCallback(async () => {
    const signal = beginRead()
    if (signal.aborted) return
    setLoading(true)
    try {
      const data = await api.accounts(signal)
      if (signal.aborted) return
      setAccounts(data.accounts)
      setAccountsLoaded(true)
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
    const expires = Math.min(+midnight, ...accounts
      .filter(account => !account.removed_at && account.enabled && account.token_status === 'valid')
      .map(account => Date.parse(account.rate_limited_until ?? ''))
      .filter(time => time > now))
    const timer = setTimeout(() => void refreshAccounts(), expires - now + 50)
    return () => clearTimeout(timer)
  }, [visible, accounts, refreshAccounts])
  const refresh = useCallback(() => {
    setVersion(v => v + 1)
    return refreshAccounts()
  }, [refreshAccounts])
  useEffect(() => { if (visible) void refresh() }, [visible, refresh, issuance.version])
  const refreshMail = async () => {
    if (view === 'aliases') setVersion(v => v + 1)
  }
  useEffect(() => () => onPushStatusChange('disconnected'), [onPushStatusChange])
  useInboxSync({
    active: visible,
    token,
    refreshNonce: dirtyVersion,
    onBackgroundRefresh: arrivalsOnly => arrivalsOnly === undefined ? refresh() : refreshMail(),
    onFullRefresh: refreshMail,
    onStatusChange: onPushStatusChange,
  })

  function show(next: View, address = '') {
    setOwner(address)
    setView(next)
  }

  const aliasCount = accounts.reduce((sum, account) => sum + account.alias_count, 0)
  const accountCount = accounts.filter(account => !account.removed_at).length
  const unfinishedCount = accounts.reduce((sum, account) => sum + account.review_count, 0)
  const generationCount = accounts.reduce((sum, account) => sum + account.generation_count, 0)
  const countLabel = (count: number) => accountsLoaded && Number.isFinite(count) ? ` (${count})` : ''
  return <div className="page-scroll">
    <div className="page-container duck-page">
      <header className="page-header">
        <div><h2>Duck 邮箱</h2><p>用别名接收邮件，隐藏你的真实邮箱地址。</p></div>
        <div className="page-actions">
          <button className="btn btn-ghost" disabled={loading} onClick={refresh}>
            <RefreshCw size={14} className={loading ? 'ui-spin' : ''} />刷新</button>
          <button className="btn" onClick={() => setEditor(null)}><Plus size={16} />新增账号</button>
        </div>
      </header>
      {error && <div role="alert">账号列表刷新失败 · {error}</div>}
      <DuckQuickIssue issuance={issuance} accounts={accounts} accountStatus={accountStatus} manage={() => show('accounts')}
        onOpenInboxForAddress={onOpenInboxForAddress} onNotify={onNotify} />
      <div className="domains-toolbar">
        <div className="segmented" role="group" aria-label="Duck 邮箱视图">
          {tabs.map(name => <button key={name} className={name === tab ? 'active' : ''} aria-pressed={name === tab}
            onClick={() => show(name === '我的别名' ? 'aliases' : 'accounts')}>
            {name}{countLabel(name === '我的别名' ? aliasCount : accountCount)}
          </button>)}
        </div>
        {view === 'accounts' && <button className="btn btn-ghost btn-sm" onClick={() => show('log')}>生成日志{countLabel(generationCount)}{unfinishedCount > 0 && ` · ${unfinishedCount} 笔未结束`}</button>}
        {(view === 'log' || view === 'review') &&
          <button className="btn btn-ghost btn-sm" onClick={() => show('accounts')}>返回账号列表</button>}
      </div>
      {view === 'accounts' ? accountStatus !== 'ready' ? (accountStatus === 'loading' ? <PageSkeleton /> : null) :
        <DuckAccountList accounts={accounts} api={api} edit={setEditor} inbox={onOpenInboxForAddress}
          aliases={address => show('aliases', address)} unresolved={address => show('review', address)} refresh={refresh} notify={onNotify} />
        : <History visible={visible} key={view} api={api} accounts={accounts} view={view} version={version}
          owner={owner} setOwner={setOwner} refreshAccounts={refreshAccounts} inbox={onOpenInboxForAddress} inspect={setOperation} />}
      {editor !== undefined && <DuckAccountDialog api={api} account={editor} close={() => setEditor(undefined)}
        saved={() => {
          setEditor(undefined)
          onNotify('账号已保存', 'success')
          show('accounts')
          void refresh()
        }} />}
      {operation && <DuckOperationDialog key={operation} api={api} id={operation} close={() => setOperation('')}
        saved={() => { onNotify('申请结果已保存', 'success'); void refresh() }} />}
    </div>
  </div>
}

interface HistoryProps {
  visible: boolean
  api: DuckApi
  accounts: AccountUsage[]
  view: Exclude<View, 'accounts'>
  version: number
  owner: string
  setOwner: (owner: string) => void
  refreshAccounts: () => Promise<void>
  inbox: (address: string) => void
  inspect: (id: string) => void
}

function History({ visible, api, accounts, view, version, owner, setOwner, refreshAccounts, inbox, inspect }: HistoryProps) {
  const requests = view !== 'aliases'
  const [search, setSearch] = useState('')
  const [day, setDay] = useState('')
  const [status, setStatus] = useState<HistoryQuery['status']>()
  const [pagination, setPagination] = useState<{ filters: HistoryQuery; cursors: string[] }>()
  const [result, setResult] = useState<{ query: HistoryQuery; rows: DuckOperation[]; cursor: string | null }>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const activeRequest = useRef<AbortController | null>(null)
  const filters = useMemo<HistoryQuery>(() => ({
    view,
    duck_address: owner || undefined, query: search.trim(), day: day || undefined, status,
  }), [view, status, owner, search, day])
  const pages = pagination?.filters === filters ? pagination.cursors : undefined
  const query = useMemo(() => ({ ...filters, cursor: pages?.at(-1) }), [filters, pages])
  const rows = result?.query === query ? result.rows : []
  const cursor = result?.query === query ? result.cursor : null
  const load = useCallback(async () => {
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    setLoading(true)
    setError('')
    try {
      const page = await api.history(query, controller.signal)
      if (controller.signal.aborted) return
      setResult({ query, rows: page.history, cursor: page.next_cursor })
    } catch (e) {
      if (!controller.signal.aborted) setError(duckError(e))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [api, query])
  useEffect(() => {
    if (!visible) return
    setLoading(true)
    const timer = setTimeout(() => void load(), search ? 240 : 0)
    return () => { clearTimeout(timer); activeRequest.current?.abort() }
  }, [visible, load, search, version])
  useEffect(() => {
    if (!visible) return
    const pending = rows.filter(item => item.status === 'pending')
    if (!pending.length) return
    const deadline = Math.min(...pending.map(item => Date.parse(item.created_at))) + 60000
    const timer = setTimeout(() => void load(), Math.max(1000, deadline - Date.now()))
    return () => clearTimeout(timer)
  }, [visible, rows, load])
  const statuses: DuckOperation['status'][] = view === 'aliases' ? ['succeeded', 'imported']
    : view === 'review' ? ['unknown', 'pending'] : ['unknown', 'pending', 'succeeded', 'failed', 'unrecoverable']
  return <>
    {view === 'log' && <div>
      <h3 className="card-title">生成日志</h3>
      <span className="duck-muted">仅显示通过 Kemail 生成别名的请求。导入的别名请在「我的别名」中查看。</span>
    </div>}
    {view === 'review' && <div>
      <h3 className="card-title mono">{owner}</h3>
      <span className="duck-muted">{accounts.find(a => a.duck_address === owner)?.review_count
        ? '账号仍有未完成的请求。正在处理的请求请稍等。若未收到地址，可在详情中记录最终结果。'
        : '已无未完成的请求，可以返回账号列表移除账号。'}</span>
    </div>}
    <div className="domains-toolbar">
      <SearchInput value={search} onChange={setSearch} placeholder={requests ? '搜索别名、账号或申请编号…' : '搜索别名或账号…'} />
      <div className="duck-actions">
        {view !== 'review' && <select className="select" aria-label="所属账号" value={owner} onChange={e => setOwner(e.target.value)}>
          <option value="">全部账号</option>
          {accounts.map(a => <option key={a.duck_address}>{a.duck_address}</option>)}
        </select>}
        <select className="select" aria-label={requests ? '生成状态' : '别名来源'} value={status || ''}
          onChange={e => setStatus(statuses.find(s => s === e.target.value))}>
          <option value="">{requests ? '全部状态' : '全部别名'}</option>
          {statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}
        </select>
        <input type="date" className="input" aria-label="日期（UTC）" title="日期（UTC）"
          value={day} onChange={e => setDay(e.target.value)} />
        {(search || (owner && view !== 'review') || day || status) && <button className="btn btn-ghost"
          onClick={() => {
            setSearch('')
            if (view !== 'review') setOwner('')
            setDay('')
            setStatus(undefined)
          }}>重置</button>}
      </div>
    </div>
    {error && <div role="alert">{error} <button className="btn btn-sm" onClick={() => load()}>重试</button></div>}
    {rows.length ? requests ? <DuckOperationList rows={rows} inspect={inspect} /> :
      <DuckAliasList refreshAccounts={refreshAccounts} api={api} rows={rows} accounts={accounts} inbox={inbox} />
      : loading ? <PageSkeleton /> : !error && <div className="card"><EmptyState icon={<AtSign size={20} />}
        title={search || owner || day || status ? '没有符合条件的记录' : requests ? '还没有生成记录' : '还没有别名'}
        description={!requests && !search && !owner && !day && !status ? '生成第一个别名后，即可在这里查看来信。' : undefined} /></div>}
    {(cursor || (pages?.length ?? 0) > 0) && <div className="duck-actions">
      <button className="btn btn-sm" disabled={loading || !(pages?.length ?? 0)} onClick={() => {
        setPagination({ filters, cursors: pages?.slice(0, -1) ?? [] })
      }}>上一页</button>
      <span className="duck-muted">第 {(pages?.length ?? 0) + 1} 页</span>
      <button className="btn btn-sm" disabled={loading || !cursor} onClick={() => {
        if (!cursor) return
        setPagination({ filters, cursors: [...(pages ?? []), cursor] })
      }}>下一页</button>
    </div>}
  </>
}
