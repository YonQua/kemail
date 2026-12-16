import { useEffect, useState, type FormEvent } from 'react'
import { duckError, type DuckApi, type DuckOperation } from '../../api/duck'
import { CopyButton, Modal } from '../../components/ui'

export const statusLabels = {
  pending: '处理中', unknown: '未收到地址', failed: '未生成',
  succeeded: '已生成', imported: '已导入', unrecoverable: '已结束，结果不明',
}

export function operationNote(item: DuckOperation) {
  if (item.status === 'pending') return '正在等待 Duck 返回结果，无需操作'
  if (item.status === 'unknown') return 'Duck 可能已生成别名，但 Kemail 没有收到地址。此申请占用申请当天 1 次额度，不影响已有别名收信。'
  if (item.status === 'unrecoverable') return '申请已结束，保留申请当天的额度占用'
  if (item.status !== 'failed') return ''
  if (item.evidence_ref) return '已确认未生成，额度已退回'
  if (item.code === 'TOKEN_INVALID') return '令牌失效，请在账号管理中更新'
  if (item.code === 'UPSTREAM_RATE_LIMITED') return 'Duck 限制了生成次数，请稍后再试'
  return '生成失败，未扣除额度'
}

interface Props {
  api: DuckApi
  id: string
  close: () => void
  saved: () => void
}

export function DuckOperationDialog({ api, id, close, saved }: Props) {
  const [item, setItem] = useState<DuckOperation>()
  const [outcome, setOutcome] = useState<'' | 'failed' | 'succeeded' | 'unrecoverable'>('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const data = event && new FormData(event.currentTarget)
    if (data && !outcome) return
    setBusy(true)
    setError('')
    try {
      const result = data && outcome ? await api.reconcile({
        operation_id: id, outcome, evidence_ref: String(data.get('evidence')),
        address: outcome === 'succeeded' ? String(data.get('address')) : undefined,
      }) : await api.operation(id)
      setItem(result.operation)
      if (data) saved()
    } catch (e) {
      setError(duckError(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void submit() }, [api, id])
  return <Modal open title="申请详情" busy={busy} onClose={close}>
    <div className="duck-form">
      <div className="duck-actions mono">申请编号 {id}<CopyButton value={id} /></div>
      {item && <>
        <div>{item.duck_address} · {statusLabels[item.status]} {item.address}</div>
        {operationNote(item) && <span className="duck-muted">{operationNote(item)}</span>}
        {item.evidence_ref && <span>确认依据 · {item.evidence_ref}</span>}
      </>}
      {error && <span role="alert">{error}</span>}
      {item?.status === 'unknown' ? <details>
        <summary>管理员手动更正记录</summary>
        <form className="duck-form" onSubmit={submit}>
          <span>仅在有明确依据时更正本地记录。此操作不会向 Duck 重新申请或找回地址，保存后不能更改。</span>
          <label>申请结果<select className="select" value={outcome}
            onChange={e => setOutcome(e.target.value === 'succeeded' ? 'succeeded' : e.target.value === 'failed' ? 'failed' : e.target.value === 'unrecoverable' ? 'unrecoverable' : '')}>
            <option value="">请选择确认结果</option>
            <option value="failed">确认未生成，退回 1 次额度</option>
            <option value="succeeded">确认已生成，补录别名</option>
            <option value="unrecoverable">无法查明，结束申请并保留额度占用</option>
          </select></label>
          {outcome === 'succeeded' && <label>已确认的别名<input className="input mono" name="address" type="email" required /></label>}
          <label>确认依据<input className="input" name="evidence" required maxLength={1000} /></label>
          <button className="btn btn-primary" disabled={busy || !outcome}>保存结果</button>
        </form>
      </details> : (!item || item.status === 'pending') && <button className="btn" disabled={busy} onClick={() => submit()}>{busy ? '查询中…' : '重新查询'}</button>}
    </div>
  </Modal>
}
