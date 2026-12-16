import { useState, type FormEvent } from 'react'
import { duckError, type DuckApi, type DuckAccount } from '../../api/duck'
import { Modal } from '../../components/ui'

interface Props {
  api: DuckApi
  account: DuckAccount | null
  close: () => void
  saved: () => void
}

export function DuckAccountDialog({ api, account, close, saved }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const restore = !!account?.removed_at
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api.save({
        duck_address: account?.duck_address ?? String(fields.get('address')).trim(),
        DUCK_TOKEN: String(fields.get('credential') || '').trim() || undefined,
        daily_limit: Number(fields.get('limit')),
        enabled: fields.has('enabled'),
        revision: account?.revision,
        restore,
      })
      saved()
    } catch (e) {
      setError(duckError(e))
    } finally {
      setBusy(false)
    }
  }
  return <Modal open title={restore ? '恢复 Duck 账号' : account ? '编辑 Duck 账号' : '新增 Duck 账号'}
    size="sm" busy={busy} onClose={close} onSubmit={save}
    footer={<><button type="button" className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '保存中…' : '保存'}</button></>}>
    <div className="duck-form">
      {!account && <span className="duck-muted">连接已注册的 Duck 账号。保存时会验证地址和令牌。</span>}
      <label>个人 Duck 地址<input className="input mono" name="address" type="email" placeholder="name@duck.com"
        required defaultValue={account?.duck_address} readOnly={!!account} /></label>
      <label>Duck 令牌<input className="input" name="credential" type="password" autoComplete="off"
        placeholder={account && !restore ? '留空保留现有令牌' : 'DUCK_TOKEN'} required={!account || restore} /></label>
      <label>每天最多生成的别名数（UTC）<input className="input tabular" name="limit" type="number" min="0"
        required defaultValue={account?.daily_limit ?? 30} /></label>
      <span className="duck-muted">每天 UTC 00:00 重置。设为 0 时无法生成新别名。</span>
      {restore ? <span>恢复后暂不生成新别名。请在编辑中重新开启。</span>
        : <label className="duck-actions"><input name="enabled" type="checkbox" defaultChecked={account?.enabled} />允许此账号生成新别名</label>}
      {!account && <span className="duck-muted">不勾选只保存账号，之后可以在编辑中开启。</span>}
      {account && !restore && <span className="duck-muted">关闭后不影响已有别名收信。取消勾选并保存后，列表会显示“移除”。</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  </Modal>
}
