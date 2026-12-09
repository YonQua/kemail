import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound, Mail } from 'lucide-react'

interface AuthGateProps {
  loading: boolean
  error: string
  initialKey: string
  initialRemember: boolean
  onLogin: (apiKey: string, remember: boolean) => Promise<void>
}

export function AuthGate({
  loading,
  error,
  initialKey,
  initialRemember,
  onLogin,
}: AuthGateProps) {
  const [apiKey, setApiKey] = useState(initialKey)
  const [remember, setRemember] = useState(initialRemember)
  const [visible, setVisible] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    await onLogin(apiKey, remember)
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="auth-brand">
          <div className="brand-mark" aria-hidden="true">
            <Mail size={18} />
          </div>
          <div>
            <h1>kemail 控制台</h1>
            <p>输入只读或管理员 API Key 进入工作台</p>
          </div>
        </div>

        <div className="auth-field">
          <label htmlFor="api-key-input">API Key</label>
          <div className="input-wrap">
            <input
              id="api-key-input"
              className="input mono"
              type={visible ? 'text' : 'password'}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="输入 READ_API_KEY 或 ADMIN_API_KEY"
              autoComplete="current-password"
              autoFocus
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon input-suffix"
              onClick={() => setVisible((prev) => !prev)}
              aria-label={visible ? '隐藏密钥' : '显示密钥'}
              title={visible ? '隐藏密钥' : '显示密钥'}
            >
              {visible ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>

        <label className="auth-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          <span>在此设备记住登录状态</span>
        </label>

        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}

        <button type="submit" className="btn btn-primary" style={{ width: '100%', height: 38 }} disabled={loading}>
          <KeyRound size={15} />
          <span>{loading ? '正在验证...' : '进入控制台'}</span>
        </button>

        <div className="auth-footer">
          <span>只读密钥可查看收件箱与统计</span>
          <a href="/api-docs" target="_blank" rel="noopener noreferrer">
            公开 API 文档
          </a>
        </div>
      </form>
    </div>
  )
}
