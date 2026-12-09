import { createInboxPush } from './push.js'
import { MAIL_PAGE_SIZE, mergeMailSummaries } from './list.js'

const MAIL_REFRESH_INTERVAL_MS = 60000
const MAIL_REFRESH_TIMEOUT_MS = 10000

export function createInboxRefreshState() {
  const push = createInboxPush()
  let pendingPushRefresh = false
  let lastPushRefresh = 0
  return {
    inboxRefreshTimer: null,
    inboxRefreshController: null,
    inboxLatestId: null,

    get canRefreshInboxInBackground() {
      return this.authorized && this.activeTab === 'inbox' && document.visibilityState === 'visible'
    },

    stopInboxRefresh() {
      clearTimeout(this.inboxRefreshTimer)
      this.inboxRefreshTimer = null
      this.inboxRefreshController?.abort()
      this.inboxRefreshController = null
    },

    pauseInboxRefresh() {
      push.stop()
      pendingPushRefresh = false
      lastPushRefresh = 0
      this.stopInboxRefresh()
    },

    queueInboxPushRefresh() {
      if (pendingPushRefresh || !this.canRefreshInboxInBackground) return
      pendingPushRefresh = true
      if (!this.inboxRefreshController) this.armInboxRefresh()
    },

    armInboxRefresh(immediate = false) {
      clearTimeout(this.inboxRefreshTimer)
      const delay = immediate ? 0 : pendingPushRefresh
        ? Math.max(500, lastPushRefresh + 5000 - Date.now())
        : push.connected ? 15 * 60000 : MAIL_REFRESH_INTERVAL_MS
      this.inboxRefreshTimer = setTimeout(() => this.refreshInboxInBackground(), delay)
    },

    scheduleInboxRefresh({ immediate = false } = {}) {
      this.stopInboxRefresh()
      if (!this.canRefreshInboxInBackground) {
        this.pauseInboxRefresh()
        return
      }
      push.start(
        (path, options) => this.apiFetch(path, options),
        () => this.queueInboxPushRefresh(),
        () => {
          if (this.canRefreshInboxInBackground && !this.inboxRefreshController) this.armInboxRefresh()
        },
      )
      this.armInboxRefresh(immediate)
    },

    handleInboxVisibilityChange() {
      this.flushMailReadsOnHidden()
      this.scheduleInboxRefresh({ immediate: true })
    },

    handleInboxPageHide() {
      this.flushMailReads()
      this.pauseInboxRefresh()
    },

    async refreshInboxInBackground() {
      this.inboxRefreshTimer = null
      if (!this.canRefreshInboxInBackground) return
      if (this.isRefreshing || this.mailLoadingMore) {
        this.scheduleInboxRefresh()
        return
      }

      if (pendingPushRefresh) {
        pendingPushRefresh = false
        lastPushRefresh = Date.now()
      }
      const requestToken = this.mailRequestToken
      const controller = new AbortController()
      this.inboxRefreshController = controller
      const timeout = setTimeout(() => controller.abort(), MAIL_REFRESH_TIMEOUT_MS)
      try {
        let messages = []
        const loadedCount = Math.max(MAIL_PAGE_SIZE, this.mails.length)
        let cursor = ''
        let data
        let latestId
        let totalCount
        do {
          const limit = Math.min(MAIL_PAGE_SIZE, loadedCount - messages.length)
          const afterId = cursor ? null : this.inboxLatestId
          data = await this.apiFetch(this.buildMailListRequestPath({
            cursor, limit, afterId, includeTotal: !cursor,
          }), { signal: controller.signal })
          if (controller.signal.aborted || requestToken !== this.mailRequestToken) return
          if (data.unchanged === true) {
            if (Number.isSafeInteger(data.latest_id)) this.inboxLatestId = data.latest_id
            return
          }
          if (!Array.isArray(data.messages)) return
          if (!cursor) {
            latestId = data.latest_id
            totalCount = data.page_info?.total_count
          }
          messages = mergeMailSummaries(messages, data.messages)
          const nextCursor = data.page_info?.has_more ? data.page_info.next_cursor : ''
          if (nextCursor && nextCursor === cursor) return
          cursor = nextCursor
        } while (cursor && messages.length < loadedCount)

        this.applyMailListResponse({
          ...data, messages, page_info: { ...data.page_info, total_count: totalCount },
        }, { background: true })
        if (Number.isSafeInteger(latestId)) this.inboxLatestId = latestId
        if (!this.activeMail && this.mails.length) this.syncReaderAfterRefresh()
        const domains = new Set(this.inboxDomains)
        if (messages.some(({ recipient_key: key }) => {
          const separator = key?.indexOf('@')
          return separator > 0 && !domains.has(key.slice(separator + 1))
        })) void this.loadDomainCatalog(true)
      } catch {
        // Manual refresh reports errors. Background failures retry on the next tick.
      } finally {
        clearTimeout(timeout)
        if (this.inboxRefreshController === controller) this.scheduleInboxRefresh()
      }
    },
  }
}
