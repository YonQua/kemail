import { useState, type FormEvent } from 'react'
import { Modal } from '../../components/ui'
import { saveAccount, resendError, type Account } from '../../api/resend'

export function AccountEditor({
  token,
  account,
  close,
  saved,
}: {
  token: string
  account: Account | null
  close: () => void
  saved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await saveAccount(token, account, new FormData(event.currentTarget))
      saved()
    } catch (e) {
      setError(resendError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={account ? '编辑 Resend 账号' : '新增 Resend 账号'}
      busy={busy}
      onClose={close}
      onSubmit={submit}
      footer={
        <>
          <button className="btn" type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? '校验中…' : '校验并保存'}
          </button>
        </>
      }
    >
      <fieldset className="sending-form" disabled={busy}>
        <label>
          账号名称
          <input className="input" name="name" required maxLength={80} defaultValue={account?.name} />
        </label>
        <label>
          API Key
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            name="key"
            required={!account}
            placeholder={account ? '留空保留原 Key' : 're_…'}
          />
        </label>
        <label>
          <input type="checkbox" name="enabled" defaultChecked={account?.enabled ?? true} /> 启用账号
        </label>
        {error && (
          <div className="domain-issue" role="alert">
            {error}
          </div>
        )}
      </fieldset>
    </Modal>
  )
}
