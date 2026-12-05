import { STATS_REFRESH_INTERVAL_MS } from './analysis/index.js'
const AUTH_STORAGE_VERSION = 1
const AUTH_STORAGE_KEYS = Object.freeze({
  session: 'kemail.console.auth.session',
  persistent: 'kemail.console.auth.persistent',
})

function buildStoredAuthPayload(token) {
  return JSON.stringify({
    version: AUTH_STORAGE_VERSION,
    token: String(token || ''),
  })
}

function parseStoredAuthPayload(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return ''

  try {
    const parsed = JSON.parse(rawValue)
    if (parsed?.version !== AUTH_STORAGE_VERSION) return ''
    return String(parsed?.token || '').trim()
  } catch (_) {
    return ''
  }
}

function readStorageAuthToken(storage, key) {
  try {
    return parseStoredAuthPayload(storage?.getItem(key) || '')
  } catch (_) {
    return ''
  }
}

function writeStorageAuthToken(storage, key, token) {
  try {
    storage?.setItem(key, buildStoredAuthPayload(token))
  } catch (_) {}
}

function removeStorageAuthToken(storage, key) {
  try {
    storage?.removeItem(key)
  } catch (_) {}
}

function clearStoredAuthTokens() {
  removeStorageAuthToken(window.sessionStorage, AUTH_STORAGE_KEYS.session)
  removeStorageAuthToken(window.localStorage, AUTH_STORAGE_KEYS.persistent)
}

function readStoredAuthToken() {
  const sessionToken = readStorageAuthToken(window.sessionStorage, AUTH_STORAGE_KEYS.session)
  const persistentToken = readStorageAuthToken(window.localStorage, AUTH_STORAGE_KEYS.persistent)
  if (sessionToken) {
    return {
      token: sessionToken,
      remember: sessionToken === persistentToken,
    }
  }

  if (persistentToken) {
    return {
      token: persistentToken,
      remember: true,
    }
  }

  return null
}

function persistStoredAuthToken(token, remember) {
  clearStoredAuthTokens()
  const normalizedToken = String(token || '').trim()
  if (!normalizedToken) return

  writeStorageAuthToken(window.sessionStorage, AUTH_STORAGE_KEYS.session, normalizedToken)
  if (remember) {
    writeStorageAuthToken(window.localStorage, AUTH_STORAGE_KEYS.persistent, normalizedToken)
  }
}

function isCredentialRejectedError(error) {
  const status = Number(error?.status || 0)
  if (status === 401 || status === 403) return true

  const message = String(error?.message || '').trim()
  return message === 'Unauthorized' || message === 'Admin access required'
}

function buildApiError(response, data, text) {
  const error = new Error(
    (data && (data.error || data.message)) || text || `Server Error: ${response?.status || 500}`
  )
  error.status = Number(response?.status || 0)
  error.code = String(data?.code || '')
  error.retryAfterSeconds = Number(response?.headers?.get('Retry-After') || 0)
  return error
}


export function createSessionState() {
  return {
    // Global App State
    authorized: false,
    // Async work may update state only while its login session is current.
    authGeneration: 0,
    authInput: '',
    authInputVisible: false,
    authRememberChoice: false,
    authError: '',
    authLoading: false,
    globalNotice: '',
    globalNoticeTone: 'error',
    globalNoticeTimer: null,

    // Dashboard & layout State
    activeTab: 'inbox', // 'inbox' | 'dashboard' | 'domains' | 'governance' | 'docs'
    isMobileDrawerOpen: false,

    adminAccessAvailable: false,
    // Internal
    baseApiUrl: location.origin,

    init() {
      this.authInput = ''
      this.authInputVisible = false
      this.authRememberChoice = false
      this.resetGovernanceState()
      this.restoreStoredAuthSession()
    },

    // --- Authentication --- //

    resetWorkspaceState() {
      this.resetInboxReaderState()
      this.clearGlobalNotice()
      this.resetAnalysisState()
      this.resetInboxQueryState()
      this.adminAccessAvailable = false
      this.resetDomainsState()
      this.resetDocsState()
      this.resetGovernanceState()
      this.activeTab = 'inbox'
      this.resetInboxPaginationState()
    },

    persistAuthSession() {
      persistStoredAuthToken(this.authInput, this.authRememberChoice)
    },

    clearAuthSession() {
      clearStoredAuthTokens()
    },

    async restoreStoredAuthSession() {
      const storedAuth = readStoredAuthToken()
      if (!storedAuth?.token) return

      this.authInput = storedAuth.token
      this.authRememberChoice = storedAuth.remember
      const loginPromise = this.login({
        silent: true,
        restore: true,
        skipWorkspaceReset: true,
        failureMessage: '已保存的密钥已失效，请重新输入',
      })
      const generation = this.authGeneration
      const restored = await loginPromise
      if (generation !== this.authGeneration) return
      if (!restored && !readStoredAuthToken()) {
        this.authInput = ''
      }
    },

    async login(options = {}) {
      if (this.authLoading) return
      const silent = options.silent === true
      this.authError = ''
      const trimmedKey = this.authInput.trim()
      if (!trimmedKey) {
        if (!silent) {
          this.authError = '请输入 API Key'
        }
        return false
      }
      this.authInput = trimmedKey
      this.authLoading = true
      const generation = ++this.authGeneration
      try {
        // 用内部消息列表验证鉴权，同时读取当前 key 是否具备管理员能力。
        const data = await this.apiFetch(this.buildMailListRequestPath())
        if (generation !== this.authGeneration) return false
        this.adminAccessAvailable = Boolean(data?.permissions?.admin)
        this.authorized = true
        // Restoring verifies credentials; only an explicit login changes storage preference.
        if (options.restore !== true) this.persistAuthSession()
        this.applyFirstMailPage(data)
        this.loadInitialData()
        this.scheduleInboxRefresh()
        return true
      } catch (e) {
        if (generation !== this.authGeneration) return false
        const credentialsRejected = isCredentialRejectedError(e)
        this.authorized = false
        this.adminAccessAvailable = false
        if (credentialsRejected) {
          this.clearAuthSession()
        }
        if (options.skipWorkspaceReset !== true) {
          this.resetWorkspaceState()
        }
        if (silent) {
          this.authError = credentialsRejected
            ? String(options.failureMessage || '')
            : '自动登录失败，请检查网络或服务状态后重试'
        } else {
          this.authError = credentialsRejected
            ? '验证失败，API Key 可能不正确'
            : `登录失败: ${e?.message || '请稍后重试'}`
        }
        return false
      } finally {
        if (generation === this.authGeneration) this.authLoading = false
      }
    },

    logout() {
      this.authGeneration += 1
      this.authorized = false
      this.clearAuthSession()
      this.authInput = ''
      this.authInputVisible = false
      this.authRememberChoice = false
      this.authError = ''
      this.authLoading = false
      this.resetWorkspaceState()
    },

    setAuthInput(event) {
      this.authInput = String(event?.target?.value || '')
    },

    toggleAuthInputVisibility() {
      this.authInputVisible = !this.authInputVisible
    },

    get authInputHidden() {
      return !this.authInputVisible
    },

    get authInputType() {
      return this.authInputVisible ? 'text' : 'password'
    },

    get authVisibilityButtonTitle() {
      return this.authInputVisible ? '隐藏密钥' : '显示密钥'
    },

    setAuthRememberChoice(event) {
      this.authRememberChoice = Boolean(event?.target?.checked)
    },

    // --- Core API Helper --- //

    async apiFetch(path, options = {}) {
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authInput}`,
      }
      const fetchOpts = { ...options, headers: { ...headers, ...(options.headers || {}) } }

      try {
        const response = await fetch(`${this.baseApiUrl}${path}`, fetchOpts)
        const text = await response.text()
        let data = null
        try {
          data = text ? JSON.parse(text) : null
        } catch (_) {}

        if (!response.ok) {
          throw buildApiError(response, data, text)
        }
        return data || {}
      } catch (err) {
        if (err instanceof Error) throw err
        throw new Error('网络请求失败')
      }
    },

    get globalNoticeClass() {
      return {
        'is-hidden': !this.globalNotice,
        success: this.globalNoticeTone === 'success',
        error: this.globalNoticeTone !== 'success',
      }
    },

    setGlobalNotice(message, tone = 'error') {
      const nextMessage = String(message || '').trim()
      if (!nextMessage) return

      if (this.globalNoticeTimer) {
        clearTimeout(this.globalNoticeTimer)
        this.globalNoticeTimer = null
      }

      this.globalNotice = nextMessage
      this.globalNoticeTone = tone === 'success' ? 'success' : 'error'
      this.globalNoticeTimer = setTimeout(() => {
        if (this.globalNotice === nextMessage) {
          this.globalNotice = ''
          this.globalNoticeTone = 'error'
        }
        this.globalNoticeTimer = null
      }, 5000)
    },

    showError(message) {
      this.setGlobalNotice(message, 'error')
    },

    showSuccess(message) {
      this.setGlobalNotice(message, 'success')
    },

    clearGlobalNotice() {
      this.globalNotice = ''
      this.globalNoticeTone = 'error'
      if (this.globalNoticeTimer) {
        clearTimeout(this.globalNoticeTimer)
        this.globalNoticeTimer = null
      }
    },

    get authOverlayClass() {
      return { hidden: this.authorized }
    },

    get authErrorClass() {
      return { 'is-hidden': !this.authError }
    },

    get authSubmitLabel() {
      return this.authLoading ? '登陆中...' : '进入控制台'
    },

    async loadInitialData() {
      this.fetchStats()
      this.loadInboxOptions()
      if (this.canUseAdminActions) {
        this.fetchManagedDomains({ silentForbidden: true })
        this.fetchGovernanceData({ force: false, showNotice: false })
      } else {
        this.managedDomains = []
        if (this.activeTab === 'domains' || this.activeTab === 'governance') {
          this.activeTab = 'inbox'
        }
      }
    },

    get canUseAdminActions() {
      return Boolean(this.adminAccessAvailable)
    },

    switchTab(nextTab, { inboxFilters } = {}) {
      if ((nextTab === 'domains' || nextTab === 'governance') && !this.canUseAdminActions) {
        nextTab = 'inbox'
      }
      const previousTab = this.activeTab
      if (previousTab === 'inbox' && nextTab !== 'inbox') this.cancelSearchFilters()
      this.activeTab = nextTab
      if (nextTab === 'inbox' && previousTab !== nextTab) void this.loadInboxOptions()
      if (nextTab === 'inbox' && (inboxFilters ||
          (previousTab !== nextTab && (this.hasAppliedMailFilters || this.mailQueryDraft.query)))) {
        this.scheduleInboxRefresh()
        return this.resetMailFilters(inboxFilters)
      }
      if (previousTab !== nextTab) this.scheduleInboxRefresh({ immediate: true })
      if (nextTab === 'dashboard') {
        const shouldRefresh =
          this.statsNeedsRefresh ||
          Date.now() - Number(this.statsLastLoadedAt || 0) >= STATS_REFRESH_INTERVAL_MS
        if (shouldRefresh) {
          this.fetchStats()
        }
      }
    },

    get isDashboardTab() {
      return this.activeTab === 'dashboard'
    },

    get isInboxTab() {
      return this.activeTab === 'inbox'
    },

    get isDomainsTab() {
      return this.activeTab === 'domains'
    },

    get isGovernanceTab() {
      return this.activeTab === 'governance'
    },

    get isDocsTab() {
      return this.activeTab === 'docs'
    },

    get shellClass() {
      return { 'is-hidden': !this.authorized }
    },

    get dashboardPanelClass() {
      return { 'is-hidden': !this.isDashboardTab }
    },

    get domainsPanelClass() {
      return { 'is-hidden': !this.isDomainsTab }
    },

    get governancePanelClass() {
      return { 'is-hidden': !this.isGovernanceTab }
    },

    get docsPanelClass() {
      return { 'is-hidden': !this.isDocsTab }
    },

    get workspaceClass() {
      return { 'is-hidden': !this.isInboxTab }
    },

    showInboxTab() {
      this.switchTab('inbox')
    },

    showDashboardTab() {
      this.switchTab('dashboard')
    },

    showDomainsTab() {
      this.switchTab('domains')
    },

    async showGovernanceTab() {
      this.switchTab('governance')
      await this.fetchGovernanceData({ force: false, showNotice: true })
    },

    get inboxTabClass() {
      return { active: this.activeTab === 'inbox' }
    },

    get dashboardTabClass() {
      return { active: this.activeTab === 'dashboard' }
    },

    get domainsTabClass() {
      return { active: this.activeTab === 'domains' }
    },

    get governanceTabClass() {
      return { active: this.activeTab === 'governance' }
    },

    get docsTabClass() {
      return { active: this.activeTab === 'docs' }
    },

    // --- Utils --- //

    formatDate(ds) {
      if (!ds) return '-'
      const d = new Date(ds)
      const now = new Date()
      // If today, show time, else show date
      if (d.toDateString() === now.toDateString()) {
        return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      }
      return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
    },

    formatDateFull(ds) {
      if (!ds) return '-'
      return new Date(ds).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    },

    formatDateWithTimeZone(ds) {
      if (!ds) return '-'
      return new Date(ds).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZoneName: 'short',
      })
    },

    formatBytes(bytes) {
      if (bytes === 0) return '0 B'
      const k = 1024
      const sizes = ['B', 'KB', 'MB', 'GB']
      const i = Math.floor(Math.log(bytes) / Math.log(k))
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
    },
  }
}
