import { formatDateFull } from '../../api/client'
import type { DuckOperation } from '../../api/duck'
import { operationNote, statusLabels } from './DuckOperationDialog'

interface Props {
  rows: DuckOperation[]
  inspect: (id: string) => void
}

export function DuckOperationList({ rows, inspect }: Props) {
  return <div className="table-wrap duck-table"><table className="data-table">
    <thead><tr><th>别名或申请编号</th><th>所属账号</th><th>申请时间</th><th>状态</th><th>说明</th><th>操作</th></tr></thead>
    <tbody>{rows.map(item => <tr key={item.operation_id}>
      <td className="mono">{item.address || item.operation_id}</td>
      <td data-label="所属账号" className="mono">{item.duck_address}</td>
      <td data-label="申请时间">{formatDateFull(item.created_at)}</td>
      <td data-label="状态">{statusLabels[item.status]}</td>
      <td data-label="说明">{operationNote(item) || '—'}</td>
      <td><button className="btn btn-sm" onClick={() => inspect(item.operation_id)}>
        详情</button></td>
    </tr>)}</tbody>
  </table></div>
}
