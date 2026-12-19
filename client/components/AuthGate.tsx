import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound, Mail } from 'lucide-react'

interface AuthGateProps {
  loading: boolean
  error: string
  onLogin: (apiKey: string) => Promise<void>
}

export function AuthGate({ loading, error, onLogin }: AuthGateProps) {
  const [apiKey, setApiKey] = useState('')
  const [visible, setVisible] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    await onLogin(apiKey)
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
            <p>输入只读、消费或管理员 API Key 进入控制台</p>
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
              placeholder="请输入访问密钥（API Key）"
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
          <span>消费密钥可查看和删除全部收件</span>
          <a href="/api-docs" target="_blank" rel="noopener noreferrer">
            公开 API 文档
          </a>
        </div>
      </form>
    </div>
  )
}
