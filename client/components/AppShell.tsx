import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AtSign,
  BarChart3,
  BookOpen,
  Globe,
  Inbox,
  LogOut,
  Mail,
  MailPlus,
  Menu,
  Moon,
  SquarePen, Send,
  SlidersHorizontal,
  ShieldCheck,
  Settings, Sun,
  X,
} from 'lucide-react'
import type { MailPermissions, Notice } from '../api/types'
import type { PushStatus } from '../hooks/useInboxPush'

type NavItem = { id: string; label: string; icon: ReactNode; access?: keyof MailPermissions }
const groups = [
  { label: '邮件', items: [
    { id: 'inbox', label: '收件箱', icon: <Inbox size={17} /> },
    { id: 'sent', label: '已发送', icon: <Send size={17} />, access: 'admin' },
  ] },
  { label: '邮箱管理', items: [
    { id: 'domains', label: '域名管理', icon: <Globe size={17} />, access: 'admin' },
    { id: 'duck', label: 'Duck 管理', icon: <AtSign size={17} />, access: 'admin' },
    { id: 'sending', label: '发信设置', icon: <SlidersHorizontal size={17} />, access: 'admin' },
  ] },
  { label: '数据与治理', items: [
    { id: 'dashboard', label: '数据报表', icon: <BarChart3 size={17} /> },
    { id: 'governance', label: '邮件清理', icon: <ShieldCheck size={17} />, access: 'admin' },
  ] },
  { label: '系统', items: [
    { id: 'preferences', label: '总设置', icon: <Settings size={17} /> },
    { id: 'docs', label: '接口文档', icon: <BookOpen size={17} /> },
  ] },
] as const satisfies readonly { label: string; items: readonly NavItem[] }[]
export type TabId = typeof groups[number]['items'][number]['id']
const navigation = new Map<string, NavItem>(groups.flatMap(group => group.items.map(item => [item.id, item] as const)))
export function isTab(value: string): value is TabId {
  return navigation.has(value)
}

export function canAccess(tab: TabId, permissions: MailPermissions) {
  const item = navigation.get(tab)
  return !!item && (!item.access || permissions[item.access])
}

interface AppShellProps {
  writing: boolean
  draftTitle?: string
  onReturn: () => void
  activeTab: TabId
  permissions: MailPermissions
  pushStatus?: PushStatus
  theme: 'light' | 'dark'
  notices: Notice[]
  onGenerate: () => void
  onCompose: () => void
  onPreload: (tab: TabId) => void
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
  writing, draftTitle, onReturn,
  activeTab,
  permissions,
  pushStatus,
  theme,
  notices,
  onGenerate,
  onCompose,
  onPreload,
  onSelectTab,
  onToggleTheme,
  onLogout,
  onDismissNotice,
  children,
}: AppShellProps) {
  const { admin: canAdmin, consume: canConsume } = permissions
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const menuCloseRef = useRef<HTMLButtonElement | null>(null)
  const prevMenuOpenRef = useRef(false)

  const activeLabel = navigation.get(activeTab)?.label || 'kemail'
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
    const desktop = matchMedia('(min-width: 961px)')
    const close = () => setMobileMenuOpen(false)
    desktop.addEventListener('change', close)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      desktop.removeEventListener('change', close)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileMenuOpen])

  const handleSelectNav = (tab: TabId) => {
    onSelectTab(tab)
    setMobileMenuOpen(false)
  }

  return (
    <div className="app-shell">
      <header className="mobile-topbar" inert={mobileMenuOpen}>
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
          <span className="mobile-topbar-title">{writing ? '写邮件' : activeLabel}</span>
        </div>

        <div className="mobile-topbar-right">
          {pushStatus && <span
            className={`status-dot ${pushStatus}`}
            title={PUSH_LABELS[pushStatus]}
            aria-label={PUSH_LABELS[pushStatus]}
          />}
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
            <div className="sidebar-brand-role">{canAdmin ? '管理员' : canConsume ? '邮件操作员' : '只读用户'}</div>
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

        {canAdmin && <button className="btn btn-primary compose-launch" onClick={() => {
          setMobileMenuOpen(false)
          onCompose()
        }}><SquarePen size={16} /> {draftTitle ? '继续编辑' : '写邮件'}</button>}
        <nav className="sidebar-nav">
          {groups.map(({ label, items }) => {
            const visible = items.filter(item => canAccess(item.id, permissions))
            if (!visible.length) return null
            return <div role="group" className={label === '系统' ? 'nav-system' : undefined} aria-label={label} key={label}>
              {canAdmin && <div className="nav-heading">{label}</div>}
              {visible.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item${!writing && activeTab === item.id ? ' active' : ''}`}
                  onMouseEnter={() => onPreload(item.id)}
                  onFocus={() => onPreload(item.id)}
                  onClick={() => handleSelectNav(item.id)}
                  aria-current={!writing && activeTab === item.id ? 'page' : undefined}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
              {label === '邮件' && <button type="button" className="nav-item" aria-haspopup="dialog"
                onClick={() => {
                  setMobileMenuOpen(false)
                  onGenerate()
                }}>
                <MailPlus size={17} />
                <span>生成地址</span>
              </button>}
            </div>
          })}
        </nav>

        <div className="sidebar-footer">
          {pushStatus && <div className="push-pill" title="收件箱新邮件通知通道状态">
            <span className={`status-dot ${pushStatus}`} aria-hidden="true" />
            <span>{PUSH_LABELS[pushStatus]}</span>
          </div>}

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

      <main className="main-stage" inert={mobileMenuOpen}>
        {draftTitle && <div className="workspace-switch" role="group" aria-label="切换工作区">
          <button aria-pressed={!writing} onClick={onReturn}>{activeLabel}</button>
          <button aria-pressed={writing} onClick={onCompose}>
            <SquarePen size={15} /><span>{draftTitle}</span>
          </button>
        </div>}
        {children}
      </main>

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
