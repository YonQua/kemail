import { useState } from 'react'
import { formatDateShort } from '../../api/client'
import { duckError, type AccountUsage, type DuckApi } from '../../api/duck'
import { ConfirmDialog, EmptyState, SearchInput, useConfirmDialog } from '../../components/ui'

interface Props {
  accounts: AccountUsage[]
  api: DuckApi
  edit: (account: AccountUsage) => void
  aliases: (owner: string) => void
  unresolved: (owner: string) => void
  inbox: (address: string) => void
  refresh: () => void
  notify: (message: string, tone?: 'success' | 'error') => void
}

const labels = { valid: '有效', invalid: '失效', unchecked: '待校验', missing: '已清除' }

export function DuckAccountList({ accounts, api, edit, aliases, unresolved, inbox, refresh, notify }: Props) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [checking, setChecking] = useState<string[]>([])
  const { confirm, dialogProps } = useConfirmDialog()
  const rows = accounts.filter(a => a.duck_address.includes(query.trim().toLowerCase()) &&
    (filter === 'removed' ? !!a.removed_at : !a.removed_at && (!filter || a.enabled === (filter === 'enabled'))))

  async function check(owner: string) {
    setChecking(prev => [...prev, owner])
    try {
      const { account } = await api.check(owner)
      notify(owner + ' 令牌' + labels[account.token_status], account.token_status === 'valid' ? 'success' : 'error')
    } catch (e) {
      notify(duckError(e))
    } finally {
      setChecking(prev => prev.filter(item => item !== owner))
      refresh()
    }
  }

  function remove(account: AccountUsage) {
    confirm({
      title: '移除 Duck 账号',
      description: `移除 ${account.duck_address} 会清除本地令牌。已生成的别名仍按原设置收信，历史保留。要再次管理别名，需要重新提供令牌。`,
      tone: 'danger',
      confirmLabel: '移除账号',
      onConfirm: async () => {
        try {
          await api.remove(account)
          notify('账号已移除', 'success')
        } catch (e) {
          notify(duckError(e))
        }
        refresh()
      },
    })
  }

  return <>
    <div className="domains-toolbar">
      <SearchInput value={query} onChange={setQuery} placeholder="搜索 Duck 账号…" />
      <select className="select" aria-label="账号状态" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">全部账号（不含已移除）</option><option value="enabled">已启用</option>
        <option value="disabled">已停用</option><option value="removed">已移除</option>
      </select>
    </div>
    {!rows.length ? <div className="card"><EmptyState title="没有符合条件的账号" /></div> :
      <div className="table-wrap duck-table"><table className="data-table">
        <thead><tr><th>账号</th><th>生成新别名</th><th>令牌</th><th>今日已生成</th><th>剩余 / 上限</th><th>操作</th></tr></thead>
        <tbody>{rows.map(a => {
          const owner = a.duck_address
          const busy = checking.includes(owner)
          return <tr key={owner}>
            <td><button className="duck-link mono" onClick={() => inbox(owner)} title="在收件箱查看">{owner}</button></td>
            <td data-label="生成新别名"><span className={a.enabled ? 'chip chip-green' : 'chip chip-neutral'}>
              {a.removed_at ? '已移除' : a.enabled ? '已启用' : '已停用'}</span></td>
            <td data-label="令牌" title={'最后校验 ' + formatDateShort(a.checked_at ?? undefined)}>{labels[a.token_status]}</td>
            <td data-label="今日已生成" className="tabular">{a.issued_today}</td>
            <td data-label="剩余 / 上限" className="tabular">{a.remaining_today} / {a.daily_limit}
              {a.rate_limited_until && Date.parse(a.rate_limited_until) > Date.now() &&
                <div className="duck-muted">Duck 限制至 {formatDateShort(a.rate_limited_until)}</div>}</td>
            <td><div className="duck-actions">
              <button className="btn btn-sm" disabled={busy} onClick={() => edit(a)}>{a.removed_at ? '恢复' : '编辑'}</button>
              {!a.removed_at && <button className="btn btn-sm btn-ghost" disabled={busy}
                onClick={() => check(owner)}>{busy ? '校验中…' : '校验令牌'}</button>}
              <button className="btn btn-sm btn-ghost" onClick={() => aliases(owner)}>查看别名</button>
              {!a.removed_at && !a.enabled && (a.review_count > 0
                ? <button className="btn btn-sm" onClick={() => unresolved(owner)}>暂不能移除 · 查看原因</button>
                : <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => remove(a)}>移除</button>)}
            </div></td>
          </tr>
        })}</tbody>
      </table></div>}
    <ConfirmDialog {...dialogProps} />
  </>
}
