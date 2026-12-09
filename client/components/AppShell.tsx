import type { ReactNode } from 'react'
import {
  BarChart3,
  BookOpen,
  Globe,
  Inbox,
  LogOut,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react'
import type { Notice, TabId } from '../api/types'
import type { PushStatus } from '../hooks/useInboxPush'

interface AppShellProps {
  activeTab: TabId
  canAdmin: boolean
  pushStatus: PushStatus
  theme: 'light' | 'dark'
  notices: Notice[]
  onSelectTab: (tab: TabId) => void
  onToggleTheme: () => void
  onLogout: () => void
  onDismissNotice: (id: number) => void
  children: ReactNode
}

const PUSH_LABELS: Record<PushStatus, string> = {
  connected: '实时推送已连接',
  connecting: '正在建立推送…',
  disabled: '60 秒自动轮询',
  disconnected: '60 秒轮询兜底',
}

export function AppShell({
  activeTab,
  canAdmin,
  pushStatus,
  theme,
  notices,
  onSelectTab,
  onToggleTheme,
  onLogout,
  onDismissNotice,
  children,
}: AppShellProps) {
  const navItems: Array<{ id: TabId; label: string; icon: ReactNode; adminOnly?: boolean }> = [
    { id: 'inbox', label: '收件箱', icon: <Inbox size={16} /> },
    { id: 'dashboard', label: '数据看板', icon: <BarChart3 size={16} /> },
    { id: 'domains', label: '域名池', icon: <Globe size={16} />, adminOnly: true },
    { id: 'governance', label: '邮件治理', icon: <ShieldCheck size={16} />, adminOnly: true },
    { id: 'docs', label: '文档中心', icon: <BookOpen size={16} /> },
  ]

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="主导航">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Mail size={16} />
          </div>
          <div className="sidebar-brand-text">
            <div className="sidebar-brand-title">kemail</div>
            <div className="sidebar-brand-role">{canAdmin ? '管理员会话' : '只读会话'}</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {navItems
            .filter((item) => !item.adminOnly || canAdmin)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item${activeTab === item.id ? ' active' : ''}`}
                onClick={() => onSelectTab(item.id)}
                aria-current={activeTab === item.id ? 'page' : undefined}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
        </nav>

        <div className="sidebar-footer">
          <div className="push-pill" title="收件箱新邮件通知通道状态">
            <span className={`status-dot ${pushStatus}`} aria-hidden="true" />
            <span>{PUSH_LABELS[pushStatus]}</span>
          </div>

          <div className="sidebar-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flex: 1 }}
              onClick={onToggleTheme}
              title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              <span>{theme === 'dark' ? '浅色' : '深色'}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onLogout}
              title="退出登录"
              aria-label="退出登录"
            >
              <LogOut size={14} />
              <span>退出</span>
            </button>
          </div>
        </div>
      </aside>

      <main className="main-stage">{children}</main>

      {notices.length > 0 && (
        <div className="toast-stack" aria-live="polite">
          {notices.map((notice) => (
            <div key={notice.id} className={`toast ${notice.tone}`} role="status">
              <span>{notice.message}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 24, height: 24 }}
                onClick={() => onDismissNotice(notice.id)}
                aria-label="关闭通知"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
