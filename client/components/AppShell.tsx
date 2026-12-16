import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AtSign,
  BarChart3,
  BookOpen,
  Globe,
  Inbox,
  LogOut,
  Mail,
  Menu,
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const menuCloseRef = useRef<HTMLButtonElement | null>(null)
  const prevMenuOpenRef = useRef(false)

  const navItems: Array<{ id: TabId; label: string; icon: ReactNode; adminOnly?: boolean }> = [
    { id: 'inbox', label: '收件箱', icon: <Inbox size={16} /> },
    { id: 'dashboard', label: '数据看板', icon: <BarChart3 size={16} /> },
    { id: 'domains', label: '域名池', icon: <Globe size={16} />, adminOnly: true },
    { id: 'duck', label: 'Duck 邮箱', icon: <AtSign size={16} />, adminOnly: true },
    { id: 'governance', label: '邮件治理', icon: <ShieldCheck size={16} />, adminOnly: true },
    { id: 'docs', label: '文档中心', icon: <BookOpen size={16} /> },
  ]

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || canAdmin)
  const activeLabel = visibleNavItems.find((item) => item.id === activeTab)?.label || 'kemail'

  useEffect(() => {
    const wasOpen = prevMenuOpenRef.current
    prevMenuOpenRef.current = mobileMenuOpen
    if (mobileMenuOpen) {
      menuCloseRef.current?.focus()
    } else if (wasOpen) {
      menuTriggerRef.current?.focus()
    }
    if (!mobileMenuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileMenuOpen])

  const handleSelectNav = (tab: TabId) => {
    onSelectTab(tab)
    setMobileMenuOpen(false)
  }

  return (
    <div className="app-shell">
      <header className="mobile-topbar">
        <div className="mobile-topbar-left">
          <button
            ref={menuTriggerRef}
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="打开导航菜单"
            aria-expanded={mobileMenuOpen}
          >
            <Menu size={18} />
          </button>
          <div className="brand-mark mobile-brand-mark" aria-hidden="true">
            <Mail size={14} />
          </div>
          <span className="mobile-topbar-title">{activeLabel}</span>
        </div>

        <div className="mobile-topbar-right">
          <span
            className={`status-dot ${pushStatus}`}
            title={PUSH_LABELS[pushStatus]}
            aria-label={PUSH_LABELS[pushStatus]}
          />
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onToggleTheme}
            title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar${mobileMenuOpen ? ' mobile-open' : ''}`}
        aria-label="主导航"
      >
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Mail size={16} />
          </div>
          <div className="sidebar-brand-text">
            <div className="sidebar-brand-title">kemail</div>
            <div className="sidebar-brand-role">{canAdmin ? '管理员会话' : '只读会话'}</div>
          </div>
          <button
            ref={menuCloseRef}
            type="button"
            className="btn btn-ghost btn-icon mobile-drawer-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="关闭导航菜单"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {visibleNavItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item${activeTab === item.id ? ' active' : ''}`}
              onClick={() => handleSelectNav(item.id)}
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
              onClick={() => {
                setMobileMenuOpen(false)
                onLogout()
              }}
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
