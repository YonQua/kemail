import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'
import { duckError, type DuckApi, type DuckOperation } from '../../api/duck'
import { Modal } from '../../components/ui'

export function DuckAliasDialog({ api, item, close, onTokenInvalid }: { api: DuckApi; item: DuckOperation; close: () => void; onTokenInvalid: () => Promise<void> }) {
  const [active, setActive] = useState<boolean>()
  const [busy, setBusy] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  async function update(value?: boolean) {
    setBusy(true)
    setActive(undefined)
    setConfirm(false)
    setError('')
    try {
      const result = await api.alias(item, value)
      setActive(result.active)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TOKEN_INVALID') void onTokenInvalid()
      setError(value !== undefined && (!(e instanceof ApiError) || e.status >= 500)
        ? '无法确认修改是否生效，请先刷新状态。' : duckError(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void update() }, [api, item])
  return <Modal open title="管理别名" description={item.address || ''} size="sm" busy={busy} onClose={close}>
    <div className="duck-form">
      <span role="status">{busy ? '正在向 DuckDuckGo 确认状态…' : active === undefined ? '暂时无法确认状态' : active ? '别名已启用' : '别名已停用'}</span>
      {error && <span role="alert">{error}</span>}
      {active !== undefined && <span>{confirm
        ? '停用后，这个别名将不再转发新邮件。已收邮件和其他别名不受影响，之后可以重新启用。'
        : active ? 'Duck 会把发往这个别名的新邮件转发到你的收件邮箱。'
          : '这个别名已停止转发新邮件。重新启用后可以继续收信。'}</span>}
      <div className="duck-actions">
        {confirm ? <button className="btn" onClick={() => setConfirm(false)}>取消</button>
          : <button className="btn" disabled={busy} onClick={() => update()}>刷新状态</button>}
        {active === true && <button className="btn btn-danger" onClick={() => confirm ? update(false) : setConfirm(true)}>
          {confirm ? '确认停用' : '停用别名'}</button>}
        {active === false && <button className="btn btn-primary" onClick={() => update(true)}>启用别名</button>}
      </div>
    </div>
  </Modal>
}
