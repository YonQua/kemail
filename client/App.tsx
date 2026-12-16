import { useDuckIssue } from './features/duck/useDuckIssue'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Mail, RefreshCw } from 'lucide-react'
import {
  clearStoredAuthToken,
  isCredentialRejectedError,
  persistStoredAuthToken,
  readStoredAuthToken,
} from './api/client'
import { listMessages } from './api/messages'
import type { MailListResponse, MailQuery, Notice, TabId } from './api/types'
import { AppShell } from './components/AppShell'
import { AuthGate } from './components/AuthGate'
import { PageSkeleton } from './components/ui'
import { InboxPage } from './features/inbox/InboxPage'
import type { PushStatus } from './hooks/useInboxPush'

const DashboardPage = lazy(() =>
  import('./features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage }))
)
const DomainsPage = lazy(() =>
  import('./features/domains/DomainsPage').then((m) => ({ default: m.DomainsPage }))
)
const GovernancePage = lazy(() =>
  import('./features/governance/GovernancePage').then((m) => ({ default: m.GovernancePage }))
)
const DuckPage = lazy(() => import('./features/duck/DuckPage').then(m => ({ default: m.DuckPage })))
const DocsPage = lazy(() =>
  import('./features/docs/DocsPage').then((m) => ({ default: m.DocsPage }))
)

const THEME_STORAGE_KEY = 'kemail.console.theme'
const TAB_STORAGE_KEY = 'kemail.console.tab'
const VALID_TABS = new Set<TabId>(['inbox', 'dashboard', 'domains', 'governance', 'duck', 'docs'])

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // ignore
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getInitialTab(): TabId {
  try {
    const saved = window.sessionStorage.getItem(TAB_STORAGE_KEY) as TabId | null
    if (saved && VALID_TABS.has(saved)) return saved
  } catch {
    // ignore
  }
  return 'inbox'
}

function PageFallback() {
  return <PageSkeleton />
}

export function App() {
  const [session, setSession] = useState<{ token: string; initialPage: MailListResponse } | null>(null)
  const [authPhase, setAuthPhase] = useState<'restoring' | 'submitting' | 'idle'>('restoring')
  const [authError, setAuthError] = useState('')

  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab)
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme)
  const [notices, setNotices] = useState<Notice[]>([])
  const [inboxPushStatus, setInboxPushStatus] = useState<PushStatus>('disconnected')
  const [duckPushStatus, setDuckPushStatus] = useState<PushStatus>('disconnected')
  const [inboxRefreshNonce, setInboxRefreshNonce] = useState(0)
  const [statsDirtyVersion, setStatsDirtyVersion] = useState(0)
  const [presetFilters, setPresetFilters] = useState<Partial<MailQuery> | null>(null)

  const noticeIdRef = useRef(0)
  const authGenRef = useRef(0)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // ignore
    }
  }, [theme])

  useEffect(() => {
    try {
      window.sessionStorage.setItem(TAB_STORAGE_KEY, activeTab)
    } catch {
      // ignore
    }
  }, [activeTab])

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'error') => {
    const text = message.trim()
    if (!text) return
    const id = ++noticeIdRef.current
    setNotices((prev) => [...prev.slice(-2), { id, message: text, tone }])
    setTimeout(() => {
      setNotices((prev) => prev.filter((item) => item.id !== id))
    }, 5000)
  }, [])

  const duckIssuance = useDuckIssue(session?.token, notify)
  const { reset: resetDuckIssuance } = duckIssuance
  const clearSessionStorage = useCallback(() => {
    clearStoredAuthToken()
    resetDuckIssuance()
  }, [resetDuckIssuance])

  const performLogin = useCallback(
    async (rawKey: string, options: { restore?: boolean } = {}) => {
      const trimmed = rawKey.trim()
      if (!trimmed) {
        if (!options.restore) setAuthError('请输入 API Key')
        return
      }
      const gen = ++authGenRef.current
      if (!options.restore) setAuthPhase('submitting')
      setAuthError('')
      try {
        const data = await listMessages(trimmed, '/api/admin/messages?limit=50&sort=desc')
        if (gen !== authGenRef.current) return
        if (!data.permissions?.admin) {
          setActiveTab((prev) => (prev === 'domains' || prev === 'governance' || prev === 'duck' ? 'inbox' : prev))
        }
        setSession({ token: trimmed, initialPage: data })
        if (!options.restore) {
          persistStoredAuthToken(trimmed)
        }
      } catch (error) {
        if (gen !== authGenRef.current) return
        const rejected = isCredentialRejectedError(error)
        if (rejected) clearSessionStorage()
        if (options.restore) {
          setAuthError(
            rejected ? '已保存的密钥已失效，请重新输入' : '自动登录失败，请检查网络后重试'
          )
        } else {
          setAuthError(
            rejected
              ? '验证失败，API Key 不正确或权限不足'
              : `登录失败: ${(error as Error)?.message || '请稍后重试'}`
          )
        }
      } finally {
        if (gen === authGenRef.current) setAuthPhase('idle')
      }
    },
    [clearSessionStorage]
  )

  useEffect(() => {
    const saved = readStoredAuthToken()
    if (saved) {
      void performLogin(saved, { restore: true })
    } else {
      resetDuckIssuance()
      setAuthPhase('idle')
    }
  }, [performLogin, resetDuckIssuance])

  const handleLogout = () => {
    authGenRef.current += 1
    clearSessionStorage()
    setSession(null)
    setActiveTab('inbox')
    setInboxPushStatus('disconnected')
    setDuckPushStatus('disconnected')
    setNotices([])
    setAuthError('')
  }

  if (!session) {
    if (authPhase === 'restoring') {
      return (
        <div className="session-restore-screen" role="status" aria-live="polite">
          <div className="session-restore-inner">
            <div className="brand-mark" aria-hidden="true">
              <Mail size={18} />
            </div>
            <div className="session-restore-text">
              <RefreshCw size={14} className="ui-spin" aria-hidden="true" />
              <span>正在恢复会话…</span>
            </div>
          </div>
        </div>
      )
    }
    return (
      <AuthGate
        loading={authPhase === 'submitting'}
        error={authError}
        onLogin={performLogin}
      />
    )
  }

  const { token, initialPage } = session
  const canAdmin = Boolean(initialPage.permissions?.admin)
  const openInboxForAddress = (address: string) => {
    setPresetFilters({ to: address })
    setActiveTab('inbox')
  }
  return (
    <AppShell
      activeTab={activeTab}
      canAdmin={canAdmin}
      pushStatus={activeTab === 'duck' ? duckPushStatus : activeTab === 'inbox' ? inboxPushStatus : 'disconnected'}
      theme={theme}
      notices={notices}
      onSelectTab={(tab) => {
        if ((tab === 'domains' || tab === 'governance' || tab === 'duck') && !canAdmin) return
        setActiveTab(tab)
      }}
      onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      onLogout={handleLogout}
      onDismissNotice={(id) => setNotices((prev) => prev.filter((item) => item.id !== id))}
    >
      <div
        style={{
          display: activeTab === 'inbox' ? 'flex' : 'none',
          flexDirection: 'column',
          height: '100%',
        }}
      >
        <InboxPage
          token={token}
          canAdmin={canAdmin}
          active={activeTab === 'inbox'}
          refreshNonce={inboxRefreshNonce}
          initialPage={initialPage}
          presetFilters={presetFilters}
          onPresetConsumed={() => setPresetFilters(null)}
          onPushStatusChange={setInboxPushStatus}
          onStatsDirty={() => setStatsDirtyVersion((n) => n + 1)}
          onNotify={notify}
        />
      </div>

      {activeTab !== 'inbox' && (
        <Suspense fallback={<PageFallback />}>
          {activeTab === 'dashboard' && (
            <DashboardPage
              token={token}
              canAdmin={canAdmin}
              theme={theme}
              dirtyVersion={statsDirtyVersion}
              onNotify={notify}
            />
          )}

          {activeTab === 'domains' && canAdmin && (
            <DomainsPage
              token={token}
              onOpenInboxForAddress={openInboxForAddress}
              onNotify={notify}
            />
          )}

          {activeTab === 'governance' && canAdmin && (
            <GovernancePage
              token={token}
              onInboxChanged={() => {
                setInboxRefreshNonce((n) => n + 1)
                setStatsDirtyVersion((n) => n + 1)
              }}
              onNotify={notify}
            />
          )}

          {activeTab === 'duck' && canAdmin && (
            <DuckPage token={token} issuance={duckIssuance} onOpenInboxForAddress={openInboxForAddress}
              onNotify={notify} dirtyVersion={statsDirtyVersion} onPushStatusChange={setDuckPushStatus} />
          )}

          {activeTab === 'docs' && (
            <DocsPage token={token} canAdmin={canAdmin} onNotify={notify} />
          )}
        </Suspense>
      )}
    </AppShell>
  )
}
