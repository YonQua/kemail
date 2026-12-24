import { Preferences, usePreferences } from './Preferences'
import { useSendingDomains } from './hooks/useSendingDomains'
import { Composer, newDraft } from './features/sending/Composer'
import { receiptLabel, type Draft } from './api/outbound'
import { createPageCache, type PageCache } from './pageCache'
import { AddressGenerator, type Source } from './features/address-generator/AddressGenerator'
import { useDuckAccounts } from './features/duck/useDuckAccounts'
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
import type { MailPermissions, MailListResponse, MailQuery, Notice } from './api/types'
import { AppShell, canAccess, isTab, type TabId } from './components/AppShell'
import { AuthGate } from './components/AuthGate'
import { PageSkeleton } from './components/ui'
import { InboxPage } from './features/inbox/InboxPage'
import type { PushStatus } from './hooks/useInboxPush'

const loadOutbox = () => import('./features/sending/OutboxPage').then(m => ({ default: m.OutboxPage }))
const loaders = {
  sent: loadOutbox,
  dashboard: () => import('./features/dashboard/DashboardPage').then(m => ({ default: m.DashboardPage })),
  domains: () => import('./features/domains/DomainsPage').then(m => ({ default: m.DomainsPage })),
  governance: () => import('./features/governance/GovernancePage').then(m => ({ default: m.GovernancePage })),
  duck: () => import('./features/duck/DuckPage').then(m => ({ default: m.DuckPage })),
  sending: () => import('./features/sending/SendingPage').then(m => ({ default: m.SendingPage })),
  docs: () => import('./features/docs/DocsPage').then(m => ({ default: m.DocsPage })),
}
const OutboxPage = lazy(loaders.sent)
const DashboardPage = lazy(loaders.dashboard)
const DomainsPage = lazy(loaders.domains)
const GovernancePage = lazy(loaders.governance)
const DuckPage = lazy(loaders.duck)
const SendingPage = lazy(loaders.sending)
const DocsPage = lazy(loaders.docs)

const THEME_STORAGE_KEY = 'kemail.console.theme'
const TAB_STORAGE_KEY = 'kemail.console.tab'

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
    const saved = window.sessionStorage.getItem(TAB_STORAGE_KEY)
    if (saved && isTab(saved)) return saved
  } catch {
    // ignore
  }
  return 'inbox'
}

function PageFallback() {
  return <PageSkeleton />
}

export function App() {
  const preferences = usePreferences()
  const [composer, setComposer] = useState<{ draft: Draft; visible: boolean; title: string }>()
  const writing = Boolean(composer?.visible)
  const hideComposer = () => setComposer(current => current && { ...current, visible: false })
  const setDraftTitle = useCallback((title: string) => {
    setComposer(current => current && { ...current, title })
  }, [])
  const [outboundVersion, setOutboundVersion] = useState(0)
  const [session, setSession] = useState<{ token: string; initialPage: MailListResponse; permissions: MailPermissions; cache: PageCache; generation: number } | null>(null)
  const [authPhase, setAuthPhase] = useState<'restoring' | 'submitting' | 'idle'>('restoring')
  const [authError, setAuthError] = useState('')

  const [auditFilters, setAuditFilters] = useState<Record<string,string>>()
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
    if (session?.generation !== authGenRef.current) return
    const text = message.trim()
    if (!text) return
    const id = ++noticeIdRef.current
    setNotices((prev) => [...prev.slice(-2), { id, message: text, tone }])
    setTimeout(() => {
      setNotices((prev) => prev.filter((item) => item.id !== id))
    }, 5000)
  }, [session])

  const canAdmin = session?.permissions.admin === true
  const duckIssuance = useDuckIssue(session?.token, canAdmin)
  const [generator, setGenerator] = useState<Source | null>(null)
  const lastSource = useRef<Source>('domain')
  const openGenerator = (source: Source) => {
    lastSource.current = source
    setGenerator(source)
  }
  const pool = useDuckAccounts(canAdmin ? session?.token : undefined,
    canAdmin && ((activeTab === 'duck' && !writing) || generator === 'duck'), duckIssuance.version)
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
        const { permissions, ...initialPage } = data
        if (!permissions) throw new Error('未收到登录权限')
        setActiveTab(prev => canAccess(prev, permissions) ? prev : 'inbox')
        setSession({ token: trimmed, initialPage, permissions, cache: createPageCache(), generation: gen })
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

  const unsent = useRef(false)
  const handleLogout = () => {
    if (unsent.current && !window.confirm('退出将丢失当前邮件内容，确定退出吗？')) return
    authGenRef.current += 1
    clearSessionStorage()
    setComposer(undefined)
    setGenerator(null)
    lastSource.current = 'domain'
    setSession(null)
    setPresetFilters(null)
    setActiveTab('inbox')
    setInboxPushStatus('disconnected')
    setDuckPushStatus('disconnected')
    setNotices([])
    setAuthError('')
  }

  const sending = useSendingDomains(canAdmin ? session?.token : undefined)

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

  const { token, initialPage, permissions } = session
  const domainsChanged = (data?: import('./api/resend').Settings) => {
    if (session.generation !== authGenRef.current) return
    if (data) sending.replace(data)
    else sending.refresh()
  }
  const compose = (next?: Draft) => {
    if (!canAdmin || session.generation !== authGenRef.current) return
    if (composer && next && composer.draft.id !== next.id) notify('请先处理当前正在编辑的邮件')
    setComposer(composer ? { ...composer, visible: true } : { draft: next ?? newDraft(), visible: true, title: '新邮件' })
  }
  const openInboxForAddress = (address: string) => {
    hideComposer()
    setPresetFilters({ to: address })
    setActiveTab('inbox')
  }
  return (
    <AppShell
      activeTab={activeTab}
      writing={writing}
      draftTitle={composer?.title}
      onReturn={hideComposer}
      permissions={permissions}
      pushStatus={writing ? undefined : activeTab === 'duck' && canAdmin ? duckPushStatus : activeTab === 'inbox' ? inboxPushStatus : undefined}
      theme={theme}
      notices={notices}
      onGenerate={() => openGenerator(lastSource.current)}
      onCompose={() => compose()}
      onPreload={tab => { if (tab !== 'preferences' && tab !== 'inbox') void loaders[tab]().catch(() => {}) }}
      onSelectTab={(tab) => {
        if (!canAccess(tab, permissions)) return
        hideComposer()
        setAuditFilters(undefined)
        setActiveTab(tab)
      }}
      onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      onLogout={handleLogout}
      onDismissNotice={(id) => setNotices((prev) => prev.filter((item) => item.id !== id))}
    >
      <div className="workspace-page" hidden={writing}>
      <div
        style={{
          display: activeTab === 'inbox' ? 'flex' : 'none',
          flexDirection: 'column',
          height: '100%',
        }}
      >
        <InboxPage
          preferences={preferences.value}
          selected={activeTab === 'inbox'}
          sending={sending}
          onCompose={(mail, forward) => compose(newDraft(mail, forward))}
          token={token}
          permissions={permissions}
          active={!writing && activeTab === 'inbox'}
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
          {activeTab === 'sent' && canAdmin && (
            <OutboxPage visible={!writing} preferences={preferences.value} compose={compose} token={token} version={outboundVersion} notify={notify} />
          )}
          {activeTab === 'dashboard' && (
            <DashboardPage
              openAudit={filters => { setAuditFilters(filters); setActiveTab('governance') }}
              cache={session.cache.dashboard}
              token={token}
              canAdmin={canAdmin}
              theme={theme}
              dirtyVersion={statsDirtyVersion}
              onNotify={notify}
            />
          )}

          {activeTab === 'domains' && canAdmin && (
            <DomainsPage
              domainsChanged={domainsChanged}
              cache={session.cache.domains}
              token={token}
              onGenerate={() => openGenerator('domain')}
              onNotify={notify}
            />
          )}

          {activeTab === 'governance' && canAdmin && (
            <GovernancePage initialFilters={auditFilters}
              cache={session.cache.governance}
              token={token}
              onInboxChanged={() => {
                if (session.generation !== authGenRef.current) return
                setInboxRefreshNonce((n) => n + 1)
                setStatsDirtyVersion((n) => n + 1)
              }}
              onNotify={notify}
            />
          )}

          {activeTab === 'duck' && canAdmin && (
            <DuckPage pool={pool} onGenerate={() => openGenerator('duck')} visible={!writing} token={token} issueVersion={duckIssuance.version} onOpenInboxForAddress={openInboxForAddress}
              onNotify={notify} dirtyVersion={statsDirtyVersion} onPushStatusChange={setDuckPushStatus} />
          )}

          {activeTab === 'sending' && canAdmin && (
            <SendingPage visible={!writing} domainsChanged={domainsChanged} token={token} onNotify={notify} />
          )}

          {activeTab === 'preferences' && <Preferences {...preferences} />}
          {activeTab === 'docs' && (
            <DocsPage cache={session.cache.docs} token={token} canAdmin={canAdmin} onNotify={notify} />
          )}
        </Suspense>
      )}
      </div>
      {canAdmin && composer && <Composer key={composer.draft.id} initial={composer.draft} unsent={unsent} token={token} sending={sending} visible={writing} onTitle={setDraftTitle}
        changed={() => {
          if (session.generation === authGenRef.current) setOutboundVersion(v => v + 1)
        }}
        close={result => {
          if (session.generation !== authGenRef.current) return
          setComposer(undefined)
          if (result) {
            setOutboundVersion(v => v + 1)
            notify(receiptLabel(result), result.status === 'accepted' ? 'success' : 'error')
          }
        }} />}
      <AddressGenerator key={session.generation} token={token} permissions={permissions} pool={pool}
        source={generator} select={openGenerator} close={() => setGenerator(null)} duck={duckIssuance}
        onNotify={notify} inbox={openInboxForAddress} manage={tab => { hideComposer(); setActiveTab(tab) }} />
    </AppShell>
  )
}
