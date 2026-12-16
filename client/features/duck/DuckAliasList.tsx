import { useState } from 'react'
import { formatDateShort } from '../../api/client'
import type { DuckApi, DuckOperation, AccountUsage } from '../../api/duck'
import { CopyButton } from '../../components/ui'
import { DuckAliasDialog } from './DuckAliasDialog'
import { statusLabels } from './DuckOperationDialog'

interface Props {
  refreshAccounts: () => Promise<void>
  api: DuckApi
  rows: DuckOperation[]
  accounts: AccountUsage[]
  inbox: (address: string) => void
}

export function DuckAliasList({ api, refreshAccounts, rows, accounts, inbox }: Props) {
  const [detail, setDetail] = useState<DuckOperation>()
  const owners = new Map(accounts.map(a => [a.duck_address, a]))
  return <>
    <div className="table-wrap duck-table"><table className="data-table">
      <thead><tr><th>别名地址</th><th>所属账号</th><th>未读</th><th>最近收信</th><th>创建时间</th><th>操作</th></tr></thead>
      <tbody>{rows.map(item => {
        const address = item.address
        const account = owners.get(item.duck_address)
        const blocked = account?.removed_at ? '账号已移除，请先恢复账号'
          : account?.token_status === 'invalid' ? '令牌失效，请先更新令牌' : ''
        return <tr key={item.operation_id}>
          <td>{address ? <div className="duck-actions">
            <button className="duck-link mono" onClick={() => inbox(address)}>{address}</button>
            <CopyButton value={address} iconOnly variant="ghost" label="复制别名" />
          </div> : <span className="mono">{item.operation_id}</span>}
            <span className="duck-muted">{statusLabels[item.status]}
              {blocked && ` · ${blocked}`}
            </span>
          </td>
          <td data-label="所属账号" className="mono">{item.duck_address}</td>
          <td data-label="未读" className="tabular">{item.unread_count
            ? <span className="chip chip-green">{item.unread_count}</span> : item.unread_count ?? '—'}</td>
          <td data-label="最近收信">{item.last_received_at ? formatDateShort(item.last_received_at) : '暂无邮件'}</td>
          <td data-label="创建时间">{formatDateShort(item.created_at)}</td>
          <td><div className="duck-actions">
            {address && <button className="btn btn-sm" onClick={() => inbox(address)}>查看邮件</button>}
            {address && <button className="btn btn-sm btn-ghost" disabled={!!blocked}
              title={blocked || '查看或更改别名的收信状态'}
              onClick={() => setDetail(item)}>管理别名</button>}
          </div></td>
        </tr>
      })}</tbody>
    </table></div>
    {detail && <DuckAliasDialog onTokenInvalid={refreshAccounts} api={api} item={detail}
      close={() => setDetail(undefined)} />}
  </>
}
