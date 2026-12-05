const AVATAR_TONE_CLASSES = [
  'avatar-tone-0',
  'avatar-tone-1',
  'avatar-tone-2',
  'avatar-tone-3',
  'avatar-tone-4',
  'avatar-tone-5',
  'avatar-tone-6',
  'avatar-tone-7',
  'avatar-tone-8',
  'avatar-tone-9',
  'avatar-tone-10',
  'avatar-tone-11',
]
const MAIL_DETAIL_CACHE_LIMIT = 20
const MAIL_DETAIL_TIMEOUT_MS = 15000
const MAIL_PAGE_SIZE = 50
const MAIL_REFRESH_INTERVAL_MS = 60000
const MAIL_REFRESH_TIMEOUT_MS = 10000
const MAIL_READ_BATCH_DELAY_MS = 150
const MAIL_READ_INTERVAL_MS = 1100
const MAIL_MUTATION_BATCH_SIZE = 100
const SEARCH_FILTER_LABELS = {
  from: '发件人',
  to: '收件人',
  subject: '主题',
}
const SEARCH_QUERY_FIELDS = Object.keys(SEARCH_FILTER_LABELS)

const SEARCH_TEXT_FIELDS = ['query', ...SEARCH_QUERY_FIELDS]

function normalizeSearchText(query = {}) {
  return Object.fromEntries(SEARCH_TEXT_FIELDS.map((field) => [field, String(query[field] || '').trim()]))
}

function normalizeMailQuery(query = {}) {
  return {
    ...normalizeSearchText(query),
    sort: query.sort === 'asc' ? 'asc' : 'desc',
    unread: query.unread === true,
    tagId: String(query.tagId || ''),
    recipientDomain: query.recipientDomain || '',
  }
}

function compareMailOrder(a, b, sort) {
  const timeOrder = a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : 0
  const order = timeOrder || a.id - b.id
  return sort === 'asc' ? order : -order
}

function findAdjacentMail(mails, activeMail, direction, sort) {
  if (!activeMail) {
    return (direction > 0 ? mails[0] : mails[mails.length - 1]) || null
  }
  if (direction > 0) {
    return mails.find((mail) => compareMailOrder(mail, activeMail, sort) > 0) || null
  }
  for (let index = mails.length - 1; index >= 0; index -= 1) {
    if (compareMailOrder(mails[index], activeMail, sort) < 0) return mails[index]
  }
  return null
}

function extractMailAddress(value) {
  const text = String(value || '').trim()
  return text.match(/<([^<>]+)>/)?.[1]?.trim() || text
}

function buildReaderAddress(value, address, original) {
  return {
    value: original || value,
    address: original || address,
  }
}

function getSafeHtmlDocument(htmlStr) {
  const safeBody = String(htmlStr || '')
  if (!safeBody) return ''

  const sanitizedBody = safeBody
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/\s+(href|src)\s*=\s*(['"])\s*javascript:[\s\S]*?\2/gi, ' $1="#"')
    .replace(/\s+(href|src)\s*=\s*javascript:[^\s>]+/gi, ' $1="#"')

  const normalizedBody = sanitizedBody.replace(/<a\b([^>]*?)>/gi, (_match, rawAttrs) => {
    let attrs = rawAttrs || ''
    if (/target\s*=/i.test(attrs)) {
      attrs = attrs.replace(/target\s*=\s*(['"]?)[^'"\s>]+\1?/i, 'target="_blank"')
    } else {
      attrs += ' target="_blank"'
    }
    if (/rel\s*=/i.test(attrs)) {
      const relMatch = attrs.match(/rel\s*=\s*(['"])(.*?)\1/i)
      if (relMatch) {
        const tokens = new Set(relMatch[2].split(/\s+/).filter(Boolean))
        tokens.add('noopener')
        tokens.add('noreferrer')
        const relValue = Array.from(tokens).join(' ')
        attrs = attrs.replace(/rel\s*=\s*(['"])(.*?)\1/i, `rel="${relValue}"`)
      }
    } else {
      attrs += ' rel="noopener noreferrer"'
    }
    return `<a${attrs}>`
  })

  const csp =
    "default-src 'none'; script-src 'none'; img-src https: data: cid:; style-src 'unsafe-inline'; font-src 'none'; connect-src 'none'; media-src https: data: cid:; frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="referrer" content="no-referrer" />',
    `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
    '</head>',
    `<body>${normalizedBody}</body>`,
    '</html>',
  ].join('')
}

function compactBodyTextValue(text) {
  const raw = String(text || '')
  const cleaned = raw.trim()
  return cleaned || '提取纯文本失败...'
}

function normalizeMailPageInfo(data = {}) {
  const pageInfo = data?.page_info || {}
  return {
    count: Number(pageInfo.count || 0),
    totalCount: pageInfo.total_count,
    hasMore: pageInfo.has_more === true,
    nextCursor: String(pageInfo.next_cursor || ''),
  }
}

function mergeMailSummaries(existing = [], incoming = []) {
  const merged = []
  const seenIds = new Set()

  for (const mail of [...existing, ...incoming]) {
    const id = Number(mail?.id || 0)
    if (!id || seenIds.has(id)) continue
    seenIds.add(id)
    merged.push(mail)
  }

  return merged
}


export function createInboxState() {
  return {
    inboxTags: [],
    inboxDomains: [],
    tagBusy: false,
    tagError: '',
    editingTagId: null,

    tagCatalogRequest: 0,
    domainCatalogRequest: 0,

    async loadInboxCatalog(path, valueField, requestField, stateField, silent = false) {
      const generation = this.authGeneration
      const request = ++this[requestField]
      const isCurrent = () => generation === this.authGeneration && request === this[requestField]
      try {
        const data = await this.apiFetch(path)
        if (isCurrent()) this[stateField] = data[valueField] || []
      } catch {
        if (!silent && isCurrent()) this.showError('筛选选项加载失败，请刷新重试')
      }
    },

    loadTagCatalog() {
      return this.loadInboxCatalog('/api/admin/tags', 'tags', 'tagCatalogRequest', 'inboxTags')
    },

    loadDomainCatalog(silent = false) {
      return this.loadInboxCatalog('/api/admin/messages/domains', 'domains', 'domainCatalogRequest', 'inboxDomains', silent)
    },

    loadInboxOptions() {
      return Promise.all([this.loadTagCatalog(), this.loadDomainCatalog()])
    },

    refreshInboxManually() {
      return Promise.all([this.loadInboxOptions(), this.fetchMails()])
    },

    changeTagFilter(event) {
      return this.updateAppliedMailFilters({ tagId: event.target.value })
    },

    changeDomainFilter(event) {
      return this.updateAppliedMailFilters({ recipientDomain: event.target.value })
    },

    get inboxTagsEmpty() {
      return this.inboxTags.length === 0
    },

    get inboxTagOptions() {
      return this.inboxTags.map((tag) => ({
        ...tag,
        label: `${tag.name}（${tag.recipient_count}）`,
        selected: String(tag.id) === this.mailQueryApplied.tagId,
      }))
    },

    get inboxDomainOptions() {
      return this.inboxDomains.map((domain) => ({ domain, selected: domain === this.mailQueryApplied.recipientDomain }))
    },

    resolveMailTags(mail) {
      return this.inboxTags.filter((tag) => mail.tag_ids?.includes(tag.id))
    },

    get readerTags() {
      return this.activeMail?.tags || []
    },

    get hasReaderTags() {
      return this.readerTags.length > 0
    },

    handleTagEnter(event) {
      if (event.isComposing) event.preventDefault()
    },

    async saveRecipientTag(event) {
      const form = event.currentTarget
      const id = this.activeMail?.id
      if (!id) return
      const name = String(new FormData(form).get('name') || '').trim()
      if (!name) return
      if (await this.writeInboxTag(`/api/admin/messages/${id}/tags`, 'POST', { name })) form.reset()
    },

    removeRecipientTag(event) {
      const id = this.activeMail?.id
      if (id) return this.writeInboxTag(`/api/admin/messages/${id}/tags/${event.currentTarget.dataset.tagId}`, 'DELETE')
    },

    get managedInboxTags() {
      return this.inboxTags.map((tag) => ({
        ...tag,
        recipientLabel: `${tag.recipient_count} 个收件人`,
        editing: tag.id === this.editingTagId,
        viewing: tag.id !== this.editingTagId,
      }))
    },

    resetTagManagerEditor() {
      this.editingTagId = null
      this.tagError = ''
    },

    editInboxTag(event) {
      const row = event.currentTarget.closest('.inbox-tag-manager-row')
      this.tagError = ''
      this.editingTagId = Number(event.currentTarget.dataset.tagId)
      this.$nextTick(() => {
        const input = row.querySelector('input[name="name"]')
        input?.focus()
        input?.select()
      })
    },

    openTagsManager() {
      this.resetTagManagerEditor()
      this.$refs.tagsManager.showModal()
    },

    closeTagsManager() {
      this.$refs.tagsManager.close()
    },

    async renameInboxTag(event) {
      const form = event.currentTarget
      const id = Number(form.dataset.tagId)
      const name = String(new FormData(form).get('name') || '').trim()
      if (!name) {
        this.tagError = '请输入标签名称'
        return
      }
      const saved = await this.writeInboxTag(`/api/admin/tags/${id}`, 'PUT', { name })
      if (saved && this.editingTagId === id) this.resetTagManagerEditor()
    },

    deleteInboxTag(event) {
      const { tagId, tagName } = event.currentTarget.dataset
      if (!confirm(`删除标签「${tagName}」及其所有地址关联？`)) return
      return this.writeInboxTag(`/api/admin/tags/${tagId}`, 'DELETE', undefined, tagId)
    },

    async writeInboxTag(path, method, body, deletedTag = '') {
      if (this.tagBusy || !this.canUseAdminActions) return false
      const generation = this.authGeneration
      this.tagBusy = true
      this.tagError = ''
      try {
        const result = await this.apiFetch(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
        if (generation !== this.authGeneration) return false
        this.scheduleInboxRefresh()
        const pendingList = this.isRefreshing || this.mailLoadingMore
        let membershipChanged = false
        const selectedTagId = Number(this.mailQueryApplied.tagId)
        if (Array.isArray(result.tag_ids)) {
          for (const mail of new Set([...this.mails, this.activeMail])) {
            if (!mail || mail.recipient_key !== result.recipient_key) continue
            membershipChanged ||= Boolean(selectedTagId) &&
              Boolean(mail.tag_ids?.includes(selectedTagId)) !== result.tag_ids.includes(selectedTagId)
            mail.tag_ids = result.tag_ids
          }
        }

        const catalog = this.loadTagCatalog()
        if (deletedTag && this.mailQueryApplied.tagId === deletedTag) {
          await this.updateAppliedMailFilters({ tagId: '' })
        } else if (membershipChanged || (pendingList && (deletedTag || Array.isArray(result.tag_ids)))) {
          await this.fetchMails()
        }
        await catalog
        return generation === this.authGeneration
      } catch (error) {
        if (generation === this.authGeneration) {
          const message = '标签操作失败：' + error.message
          if (this.$refs.tagsManager?.open) this.tagError = message
          else this.showError(message)
        }
        return false
      } finally {
        if (generation === this.authGeneration) this.tagBusy = false
      }
    },

    resetInboxPaginationState() {
      this.stopInboxRefresh()
      this.inboxLatestId = null
      this.mailLoadingMore = false
      this.mailNextCursor = ''
      this.mailHasMore = false
      this.mailListReachedEnd = false
      this.mailRequestToken += 1
      this.isRefreshing = false
      this.mailServerTotal = 0
    },

    resetInboxQueryState() {
      this.inboxTags = []
      this.inboxDomains = []
      this.tagBusy = false
      this.resetTagManagerEditor()
      this.closeSearchFilters()
      this.mailListFailed = false
      this.mails = []
      this.mailQueryDraft = normalizeSearchText()
      this.mailQueryApplied = normalizeMailQuery()
      this.selectedIds = []
    },

    resetInboxReaderState() {
      this.mailReadEpoch += 1
      this.mailReadNotBefore = 0
      clearTimeout(this.mailReadTimer)
      this.mailReadTimer = null
      this.pendingMailReadIds.clear()
      this.inflightMailReadIds.clear()
      this.confirmedMailReadIds.clear()
      this.clearActiveMailState()
      this.detailCache.clear()
    },

    mails: [],
    // List Query State
    mailQueryDraft: normalizeSearchText(),
    mailQueryApplied: normalizeMailQuery(),
    selectedIds: [],
    isRefreshing: false,
    mailLoadingMore: false,
    mailNextCursor: '',
    mailHasMore: false,
    mailListReachedEnd: false,
    mailRequestToken: 0,
    mailServerTotal: 0,

    // Reader State
    activeMail: null,
    activeMailDetail: null,
    detailLoading: false,
    renderMode: 'text', // 'html', 'text', 'source'
    detailController: null,
    detailCache: new Map(),
    pendingMailReadIds: new Set(),
    inflightMailReadIds: new Set(),
    confirmedMailReadIds: new Set(),
    mailReadTimer: null,
    mailReadNotBefore: 0,
    mailReadEpoch: 0,

    mailListFailed: false,

    get searchFilterFields() {
      return Object.entries(SEARCH_FILTER_LABELS).map(([field, label]) => ({
        field, label, value: this.mailQueryDraft[field],
      }))
    },

    updateSearchField(event) {
      const { field } = event.target.dataset
      if (Object.hasOwn(SEARCH_FILTER_LABELS, field)) {
        this.mailQueryDraft[field] = event.target.value
      }
    },

    openSearchFilters() {
      this.$refs.inboxSearchDialog.showModal()
    },

    closeSearchFilters() {
      const dialog = this.$refs?.inboxSearchDialog
      if (dialog?.open) dialog.close()
    },

    cancelSearchFilters() {
      for (const field of SEARCH_QUERY_FIELDS) {
        this.mailQueryDraft[field] = this.mailQueryApplied[field]
      }
      this.closeSearchFilters()
    },

    get hasKeywordInput() {
      return Boolean(this.mailQueryDraft.query || this.mailQueryApplied.query)
    },

    clearSearchKeyword() {
      this.mailQueryDraft.query = ''
      if (this.mailQueryApplied.query) return this.updateAppliedMailFilters({ query: '' })
    },

    updateFilterKeyword(event) {
      this.mailQueryDraft.query = String(event?.target?.value || '')
    },

    get inboxViewOrder() {
      const { sort, unread } = this.mailQueryApplied
      return unread ? `unread-${sort}` : sort
    },

    updateInboxViewOrder(event) {
      const value = event.target.value
      return this.updateAppliedMailFilters({
        unread: value.startsWith('unread-'),
        sort: value.endsWith('asc') ? 'asc' : 'desc',
      })
    },

    submitSearchKeyword() {
      return this.updateAppliedMailFilters({ query: this.mailQueryDraft.query })
    },

    async applyMailFilters() {
      this.closeSearchFilters()
      const { from, to, subject } = this.mailQueryDraft
      await this.updateAppliedMailFilters({ from, to, subject })
    },

    async updateAppliedMailFilters(changes) {
      const query = normalizeMailQuery({ ...this.mailQueryApplied, ...changes })
      for (const field of SEARCH_TEXT_FIELDS) {
        if (Object.hasOwn(changes, field)) this.mailQueryDraft[field] = query[field]
      }
      await this.commitMailQuery(query)
    },

    async commitMailQuery(query) {
      if (Object.keys(query).some((field) => query[field] !== this.mailQueryApplied[field])) {
        this.mailQueryApplied = query
        this.clearActiveMailState()
        this.mails = []
        this.selectedIds = []
        this.mailNextCursor = ''
        this.mailHasMore = false
        this.mailServerTotal = 0
      }
      await this.fetchMails()
    },

    buildMailListRequestPath(options = {}) {
      const query = this.mailQueryApplied
      const params = new URLSearchParams()
      params.set('limit', String(options.limit || MAIL_PAGE_SIZE))
      for (const field of SEARCH_QUERY_FIELDS) {
        if (query[field]) params.set(field, query[field])
      }
      if (query.query) {
        params.set('q', query.query)
      }
      if (query.unread) {
        params.set('unread', '1')
      }
      if (query.tagId) params.set('tag_id', query.tagId)
      if (query.recipientDomain) params.set('recipient_domain', query.recipientDomain)
      if (query.sort) {
        params.set('sort', query.sort)
      }
      if (options.cursor) {
        params.set('cursor', options.cursor)
        if (options.includeTotal === false) params.set('include_total', '0')
      }
      if (options.afterId != null) {
        params.set('after_id', String(options.afterId))
      }
      return `/api/admin/messages?${params.toString()}`
    },

    applyMailListResponse(data, options = {}) {
      this.mailListFailed = false
      if (typeof data?.permissions?.admin === 'boolean') {
        this.adminAccessAvailable = data.permissions.admin
      }

      const pageInfo = normalizeMailPageInfo(data)
      const messages = Array.isArray(data?.messages) ? data.messages : []
      // Merge reads confirmed since the last full refresh so older responses cannot undo them.
      const decorated = messages.map((mail) => this.decorateMailSummary(
        this.confirmedMailReadIds.has(mail.id) ? { ...mail, is_read: 1 } : mail
      ))

      if (Number.isFinite(pageInfo.totalCount)) this.mailServerTotal = pageInfo.totalCount
      this.mailNextCursor = pageInfo.nextCursor
      this.mailHasMore = pageInfo.hasMore
      if (!options.append && this.selectedIds.length) {
        if (options.background) {
          const visibleIds = new Set(decorated.map((mail) => String(mail.id)))
          this.selectedIds = this.selectedIds.filter((id) => visibleIds.has(String(id)))
        } else {
          this.selectedIds = []
        }
      }
      this.mails = options.append ? mergeMailSummaries(this.mails, decorated) : decorated
      if (options.append || options.background) this.syncActiveMailReference()
      if (this.mailQueryApplied.unread) {
        this.removeMailsFromList(this.mails.filter((mail) => mail.is_read).map((mail) => mail.id))
      }
      this.refreshMailUiState()
      this.refreshMailListBoundaryState()
    },

    updateMailListBoundaryState(event) {
      const container = event?.target || this.$refs?.mailList
      if (!container) {
        this.mailListReachedEnd = false
        return
      }

      const threshold = 24
      this.mailListReachedEnd =
        container.scrollHeight <= container.clientHeight + threshold ||
        container.scrollTop + container.clientHeight >= container.scrollHeight - threshold
    },

    refreshMailListBoundaryState() {
      this.$nextTick(() => {
        this.updateMailListBoundaryState({
          target: this.$refs?.mailList || null,
        })
      })
    },

    // --- Mail List & Actions --- //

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

    scheduleInboxRefresh({ immediate = false } = {}) {
      this.stopInboxRefresh()
      if (!this.canRefreshInboxInBackground) return
      this.inboxRefreshTimer = setTimeout(() => this.refreshInboxInBackground(), immediate ? 0 : MAIL_REFRESH_INTERVAL_MS)
    },

    handleInboxVisibilityChange() {
      this.flushMailReadsOnHidden()
      this.scheduleInboxRefresh({ immediate: true })
    },

    async refreshInboxInBackground() {
      this.inboxRefreshTimer = null
      if (!this.canRefreshInboxInBackground) return
      if (this.isRefreshing || this.mailLoadingMore) {
        this.scheduleInboxRefresh()
        return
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
        void this.loadDomainCatalog(true)
      } catch {
        // Manual refresh reports errors. Background failures retry on the next tick.
      } finally {
        clearTimeout(timeout)
        if (this.inboxRefreshController === controller) this.scheduleInboxRefresh()
      }
    },

    applyFirstMailPage(data) {
      this.applyMailListResponse(data)
      if (Number.isSafeInteger(data.latest_id)) this.inboxLatestId = data.latest_id
      this.syncReaderAfterRefresh()
    },

    async fetchMails() {
      this.inboxRefreshController?.abort()
      this.inboxLatestId = null
      this.mailListFailed = false
      this.cancelDetailRequest()
      this.detailCache.clear()
      this.confirmedMailReadIds.clear()
      this.isRefreshing = true
      this.mailLoadingMore = false
      this.mailListReachedEnd = false
      const requestToken = ++this.mailRequestToken
      try {
        const data = await this.apiFetch(this.buildMailListRequestPath())
        if (requestToken !== this.mailRequestToken) return
        this.applyFirstMailPage(data)
      } catch (e) {
        if (requestToken !== this.mailRequestToken) return
        this.mailListFailed = true
        this.showError('邮件列表加载失败: ' + e.message)
      } finally {
        if (requestToken === this.mailRequestToken) {
          this.isRefreshing = false
        }
      }
    },

    async refetchCurrentMailQuery() {
      this.clearSelectedIds()
      await this.fetchMails()
    },

    async loadMoreMails() {
      if (this.isRefreshing || this.mailLoadingMore || !this.mailHasMore || !this.mailNextCursor) {
        return
      }

      this.inboxRefreshController?.abort()
      const requestToken = ++this.mailRequestToken
      this.mailLoadingMore = true
      try {
        const data = await this.apiFetch(
          this.buildMailListRequestPath({
            cursor: this.mailNextCursor,
            includeTotal: false,
          })
        )
        if (requestToken !== this.mailRequestToken) return
        this.applyMailListResponse(data, { append: true })
      } catch (error) {
        if (requestToken !== this.mailRequestToken) return
        this.showError('加载更多邮件失败: ' + error.message)
      } finally {
        if (requestToken === this.mailRequestToken) {
          this.mailLoadingMore = false
        }
      }
    },

    get appliedSearchFilters() {
      return Object.entries(SEARCH_FILTER_LABELS)
        .filter(([field]) => this.mailQueryApplied[field])
        .map(([field, label]) => ({ field, label, value: this.mailQueryApplied[field] }))
    },

    get hasAppliedMailFilters() {
      const query = this.mailQueryApplied
      return SEARCH_QUERY_FIELDS.some((field) => Boolean(query[field])) ||
        Boolean(query.query || query.unread || query.tagId || query.recipientDomain)
    },

    get mailCountLabel() {
      return `已加载 ${this.mails.length} 封 · 查询时共 ${this.mailServerTotal} 封`
    },
    get showLoadMoreMails() {
      return this.mailLoadingMore || (this.mailHasMore && this.mailListReachedEnd)
    },
    get loadMoreMailsButtonLabel() {
      return this.mailLoadingMore ? '加载中...' : '加载更多'
    },
    get loadMoreMailsDisabled() {
      return this.isRefreshing || this.mailLoadingMore || !this.mailHasMore
    },
    get hasSelectedIds() {
      return this.selectedIds.length > 0
    },
    get selectedCount() {
      return this.selectedIds.length
    },
    get isMailListEmpty() {
      return this.mails.length === 0 && !this.mailHasMore
    },
    get mailEmptyStateLabel() {
      if (this.isRefreshing) return '正在加载邮件…'
      if (this.mailListFailed) return '加载失败，请刷新列表重试'
      return this.hasAppliedMailFilters ? '没有匹配当前筛选条件的邮件' : '没有找到邮件'
    },
    get batchActionsClass() {
      return { 'is-hidden': !this.hasSelectedIds }
    },
    get refreshButtonLabel() {
      return this.isRefreshing ? '正在刷新' : '刷新列表'
    },
    clearSelectedIds() {
      this.selectedIds = []
      this.refreshMailUiState()
    },
    // Avatar Logic
    getAvatarInitial(sender) {
      if (!sender) return '?'
      const name = this.extractName(sender).trim()
      return name ? name.charAt(0).toUpperCase() : '?'
    },

    getAvatarToneClass(sender) {
      if (!sender) return AVATAR_TONE_CLASSES[0]
      let hash = 0
      for (let i = 0; i < sender.length; i++) hash = sender.charCodeAt(i) + ((hash << 5) - hash)
      return AVATAR_TONE_CLASSES[Math.abs(hash) % AVATAR_TONE_CLASSES.length]
    },

    extractName(senderStr) {
      if (!senderStr) return '-'
      const match = senderStr.match(/^"?([^"]+)"?\s*<.*>$/) || senderStr.match(/^([^<]+)<.*>$/)
      return match ? match[1].trim() : senderStr.split('@')[0]
    },

    formatSenderBucketLabel(senderStr) {
      const text = String(senderStr || '').trim()
      if (!text) return '未知'
      if (text.includes('<')) return this.extractName(text)
      return text
    },

    decorateMailSummary(mail) {
      const inbox = this
      const senderName = mail.original_sender || this.extractName(mail.sender)
      const initial = senderName && senderName !== '-' ? senderName.charAt(0).toUpperCase() : '?'
      return {
        ...mail,
        get tags() { return inbox.resolveMailTags(this) },
        sender_name: senderName,
        received_label: this.formatDate(mail.received_at),
        subject_label: mail?.subject || '无主题',
        delete_label: `删除邮件：${mail?.subject || '无主题'}`,
        preview_label: mail?.preview || '暂无预览文本...',
        avatar_initial: initial,
        avatar_class: this.getAvatarToneClass(mail.sender),
        card_class: {},
        is_selected: false,
      }
    },

    decorateMailDetail(detail) {
      const attachments = Array.isArray(detail?.attachments)
        ? detail.attachments.map((att) => ({
            ...att,
            filename_label: att?.filename || '未命名附件',
            size_label: this.formatBytes(att?.size || 0),
          }))
        : []

      return {
        ...detail,
        attachments,
        sender_meta: buildReaderAddress(
          detail?.sender, extractMailAddress(detail?.sender), detail?.original_sender
        ),
        recipient_meta: buildReaderAddress(
          detail?.recipient, detail?.recipient, detail?.original_recipient
        ),
        subject_label: detail?.subject || '无主题',
        received_full_label: this.formatDateFull(detail?.received_at),
        content_text_label: compactBodyTextValue(detail?.content?.text),
        content_source_label:
          detail?.content?.source || (detail?.source_available ? '原始 MIME 为空。' : '当前邮件未保存原始 MIME。'),
        safe_content_html: getSafeHtmlDocument(detail?.content?.html),
      }
    },

    updateMailCardClass(mail, active) {
      const unread = !mail.is_read
      if (mail.card_class?.active !== active || mail.card_class?.unread !== unread) {
        mail.card_class = { active, unread }
      }
    },

    refreshMailUiState() {
      const activeMailId = this.activeMail ? this.activeMail.id : null
      const selectedIds = new Set(this.selectedIds.map((id) => String(id)))
      this.mails.forEach((mail) => {
        this.updateMailCardClass(mail, mail.id === activeMailId)
        mail.is_selected = selectedIds.has(String(mail.id))
      })
    },

    resetDetailScroll() {
      requestAnimationFrame(() => {
        const container = document.querySelector('.detail-body')
        if (container) container.scrollTop = 0
      })
    },

    findMailById(id) {
      return this.mails.find((mail) => mail.id === id) || null
    },

    readMailIdFromEvent(event) {
      const rawId = event?.currentTarget?.dataset?.mailId || ''
      const id = Number.parseInt(rawId, 10)
      return Number.isFinite(id) && id > 0 ? id : null
    },

    syncActiveMailReference() {
      if (!this.activeMail) return
      const nextActiveMail = this.findMailById(this.activeMail.id)
      if (nextActiveMail) {
        this.activeMail = nextActiveMail
      }
    },

    cancelDetailRequest() {
      this.detailController?.abort()
      this.detailController = null
      this.detailLoading = false
      if (this.activeMailDetail?.id !== this.activeMail?.id) this.activeMailDetail = null
    },

    clearActiveMailState() {
      this.cancelDetailRequest()
      this.activeMail = null
      this.activeMailDetail = null
      this.isMobileDrawerOpen = false
    },

    // --- Reader logic --- //

    async navigateMailByKey(event) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
      if (event.target.closest('input, textarea, select, button, a, [contenteditable]')) return
      event.preventDefault()
      const mail = findAdjacentMail(
        this.mails,
        this.activeMail,
        event.key === 'ArrowDown' ? 1 : -1,
        this.mailQueryApplied.sort
      )
      if (!mail) return
      const card = this.$refs.mailList.querySelector(`.email-card[data-mail-id="${mail.id}"]`)
      card?.focus({ preventScroll: true })
      card?.closest('.email-row')?.scrollTo({ left: 0 })
      card?.scrollIntoView({ block: 'center', inline: 'nearest' })
      await this.openMail(mail)
    },

    resetMailSwipe(event) {
      event.currentTarget.dataset.swiped = ''
    },

    trackMailSwipe(event) {
      event.currentTarget.dataset.swiped = 'true'
    },

    async openMailByKey(event) {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault()
      const mail = this.findMailById(this.readMailIdFromEvent(event))
      if (mail) await this.openMail(mail)
    },

    async openMailByEvent(event) {
      const row = event.currentTarget.closest('.email-row')
      if (row && (row.dataset.swiped || row.scrollLeft > 1)) {
        row.dataset.swiped = ''
        row.scrollTo({ left: 0, behavior: 'smooth' })
        return
      }
      const mailId = this.readMailIdFromEvent(event)
      if (!mailId) return
      const mail = this.findMailById(mailId)
      if (!mail) return
      event.currentTarget.focus({ preventScroll: true })
      await this.openMail(mail)
    },

    async copyMailAddress(event) {
      const value = event.currentTarget.dataset.address
      if (!value) return
      try {
        await this.copyTextToClipboard(value)
        this.showSuccess('邮箱地址已复制')
      } catch (_) {
        this.showError('复制失败，请手动选择地址复制')
      }
    },

    async filterMailAddress(event) {
      const { field, address } = event.currentTarget.dataset
      if (!address || field === 'subject' || !SEARCH_QUERY_FIELDS.includes(field)) return
      await this.updateAppliedMailFilters({ [field]: address })
    },

    async resetMailFilters(filters = {}) {
      const query = normalizeMailQuery({ ...filters, sort: this.mailQueryApplied.sort })
      this.mailQueryDraft = normalizeSearchText(query)
      this.closeSearchFilters()
      await this.commitMailQuery(query)
    },

    async clearSearchFilter(event) {
      const { field } = event.currentTarget.dataset
      if (!Object.hasOwn(SEARCH_FILTER_LABELS, field)) return
      await this.updateAppliedMailFilters({ [field]: '' })
    },

    showMailDetail(detail) {
      // Content is cached; mutable flags follow the current list and confirmed writes.
      detail.is_read = Boolean(this.activeMail.is_read || this.confirmedMailReadIds.has(detail.id))
      this.activeMailDetail = detail
      this.renderMode = detail.content?.html ? 'html' : 'text'
      this.resetDetailScroll()
    },

    async openMail(mail) {
      this.isMobileDrawerOpen = true
      this.queueMailRead(mail.id)
      await this.loadMailDetail(mail)
    },

    syncReaderAfterRefresh() {
      const selected = this.activeMail && this.findMailById(this.activeMail.id)
      const mail = selected || this.mails[0]
      if (!mail) {
        this.clearActiveMailState()
      } else if (selected && this.activeMailDetail?.id === selected.id) {
        this.activeMail = selected
      } else {
        void this.loadMailDetail(mail)
      }
    },

    async loadMailDetail(mail) {
      if (this.activeMail?.id === mail.id && this.detailLoading) return

      this.cancelDetailRequest()
      const previousMail = this.activeMail
      this.activeMail = this.findMailById(mail.id) || mail
      if (previousMail && previousMail !== this.activeMail) {
        this.updateMailCardClass(previousMail, false)
      }
      this.updateMailCardClass(this.activeMail, true)

      const cached = this.detailCache.get(mail.id)
      if (cached) {
        this.detailCache.delete(mail.id)
        this.detailCache.set(mail.id, cached)
        this.showMailDetail(cached)
        return
      }

      // Hide the previous detail while loading, retaining its DOM and iframe for reuse.
      this.detailLoading = true
      const controller = new AbortController()
      this.detailController = controller
      const timeout = setTimeout(() => controller.abort(), MAIL_DETAIL_TIMEOUT_MS)
      try {
        const data = await this.apiFetch(`/api/admin/messages/${mail.id}`, { signal: controller.signal })
        if (this.detailController !== controller) return
        const detail = this.decorateMailDetail(data.message || {})
        this.detailCache.set(mail.id, detail)
        if (this.detailCache.size > MAIL_DETAIL_CACHE_LIMIT) {
          this.detailCache.delete(this.detailCache.keys().next().value)
        }
        this.showMailDetail(detail)
      } catch (error) {
        if (this.detailController !== controller) return
        this.activeMailDetail = null
        this.showError(controller.signal.aborted ? '邮件加载超时，请重新打开重试' : '邮件详情加载失败')
      } finally {
        clearTimeout(timeout)
        if (this.detailController === controller) {
          this.detailController = null
          this.detailLoading = false
        }
      }
    },

    applyMailReadStateLocally(ids, read = 1) {
      const idSet = new Set(
        (Array.isArray(ids) ? ids : [ids])
          .map((id) => parseInt(String(id || ''), 10))
          .filter((id) => Number.isFinite(id) && id > 0)
      )
      if (!idSet.size) return

      this.mails.forEach((mail) => {
        if (idSet.has(mail.id)) {
          mail.is_read = read ? 1 : 0
        }
      })
      if (this.activeMail && idSet.has(this.activeMail.id)) {
        this.activeMail.is_read = read ? 1 : 0
      }
      if (this.activeMailDetail && idSet.has(this.activeMailDetail.id)) {
        this.activeMailDetail.is_read = read ? 1 : 0
      }
      this.refreshMailUiState()
    },

    commitMailRead(ids) {
      ids.forEach((id) => this.confirmedMailReadIds.add(id))
      this.applyMailReadStateLocally(ids)
      if (this.mailQueryApplied.unread) this.removeMailsFromList(ids)
      void this.refreshStatsAfterMutation()
    },

    removeMailsFromList(ids) {
      const idSet = new Set(ids)
      const removed = this.mails.filter((mail) => idSet.has(mail.id))
      if (!removed.length) return
      const removedIds = new Set(removed.map((mail) => mail.id))
      const focusedCard = document.activeElement?.closest('.email-card')
      const restoreFocus = focusedCard && this.$refs.mailList.contains(focusedCard)
        && removedIds.has(Number(focusedCard.dataset.mailId))
      this.mails = this.mails.filter((mail) => !removedIds.has(mail.id))
      this.selectedIds = this.selectedIds.filter((id) => !removedIds.has(Number(id)))
      if (restoreFocus) {
        this.$nextTick(() => {
          if (document.activeElement === document.body || document.activeElement === focusedCard) {
            this.$refs.mailList.focus({ preventScroll: true })
          }
        })
      }
      this.refreshMailListBoundaryState()
    },

    queueMailRead(mailId) {
      if (!Number.isSafeInteger(mailId) || mailId < 1) return
      if (!this.canUseAdminActions || !this.authorized || this.findMailById(mailId)?.is_read
        || this.confirmedMailReadIds.has(mailId) || this.inflightMailReadIds.has(mailId)) return
      this.pendingMailReadIds.add(mailId)
      this.scheduleMailReads()
    },

    scheduleMailReads() {
      if (this.mailReadTimer !== null || this.inflightMailReadIds.size || !this.pendingMailReadIds.size) return
      const delay = Math.max(MAIL_READ_BATCH_DELAY_MS, this.mailReadNotBefore - Date.now())
      this.mailReadTimer = setTimeout(() => this.flushMailReads(), delay)
    },

    flushMailReadsOnHidden() {
      if (document.hidden) this.flushMailReads()
    },

    async flushMailReads() {
      clearTimeout(this.mailReadTimer)
      this.mailReadTimer = null
      if (!this.canUseAdminActions || !this.authorized || !this.pendingMailReadIds.size || this.inflightMailReadIds.size) return
      if (Date.now() < this.mailReadNotBefore) {
        this.scheduleMailReads()
        return
      }
      const epoch = this.mailReadEpoch
      const ids = [...this.pendingMailReadIds].slice(0, MAIL_MUTATION_BATCH_SIZE)
      ids.forEach((id) => {
        this.pendingMailReadIds.delete(id)
        this.inflightMailReadIds.add(id)
      })
      // Share the write budget with other console actions; 429 supplies the server's cooldown.
      this.mailReadNotBefore = Date.now() + MAIL_READ_INTERVAL_MS
      try {
        await this.apiFetch('/api/admin/messages/read', {
          method: 'PUT',
          body: JSON.stringify({ ids, read: 1 }),
          keepalive: true,
        })
        if (epoch !== this.mailReadEpoch) return
        this.commitMailRead(ids)
      } catch (error) {
        if (epoch !== this.mailReadEpoch) return
        if (error.status === 429) {
          ids.forEach((id) => this.pendingMailReadIds.add(id))
          const retrySeconds = Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds > 0
            ? error.retryAfterSeconds : 60
          this.mailReadNotBefore = Date.now() + retrySeconds * 1000
          this.showError('标记已读暂时受限，将在限制解除后重试')
        } else {
          this.showError('标记阅读失败，请重新打开邮件或批量标记重试')
        }
      } finally {
        if (epoch === this.mailReadEpoch) {
          this.inflightMailReadIds.clear()
          this.scheduleMailReads()
        }
      }
    },

    closeMobileDrawer() {
      this.isMobileDrawerOpen = false
    },

    get detailPanelClass() {
      return { 'drawer-open': this.isMobileDrawerOpen }
    },

    get showDetailEmptyState() {
      return !this.activeMailDetail && !this.detailLoading
    },

    get showDetailContent() {
      return Boolean(this.activeMailDetail)
    },

    get detailContentVisible() {
      return !this.detailLoading
    },

    get detailChipClass() {
      const status = String(this.activeMailDetail?.parse_status || '')
      return status === 'parsed' || status === 'parsed_source_truncated'
        ? 'chip-green'
        : 'chip-gray'
    },

    get detailChipLabel() {
      const status = String(this.activeMailDetail?.parse_status || '')
      if (status === 'parsed') return '完整解析'
      if (status === 'parsed_source_truncated') return '已解析，原文未保存'
      if (status === 'parse_skipped') return '未完整解析，保留原文'
      if (status === 'parse_skipped_source_truncated') return '未完整解析'
      if (status === 'too_large') return '原文过大'
      return '邮件详情'
    },

    get detailSubjectLabel() {
      return this.activeMailDetail?.subject_label || '无主题'
    },

    get hasAttachments() {
      return Boolean(this.activeMailDetail?.attachments?.length)
    },

    get detailHasHtmlBody() {
      return Boolean(this.activeMailDetail?.content?.html)
    },

    get detailHasRawSource() {
      return this.canUseAdminActions && Boolean(this.activeMailDetail?.source_available)
    },

    get hasDetailActions() {
      return Boolean(this.activeMailDetail && !this.detailLoading)
    },

    get htmlRenderModeButtonClass() {
      return { 'btn-primary': this.renderMode === 'html' }
    },

    get textRenderModeButtonClass() {
      return { 'btn-primary': this.renderMode === 'text' }
    },

    get sourceRenderModeButtonClass() {
      return { 'btn-primary': this.renderMode === 'source' }
    },

    setRenderModeHtml() {
      this.renderMode = 'html'
      this.resetDetailScroll()
    },

    setRenderModeText() {
      this.renderMode = 'text'
      this.resetDetailScroll()
    },

    setRenderModeSource() {
      this.renderMode = 'source'
      this.resetDetailScroll()
    },

    get showHtmlView() {
      return Boolean(this.renderMode === 'html' && this.activeMailDetail?.content?.html)
    },

    get showTextView() {
      return Boolean(
        this.renderMode === 'text' ||
        (this.renderMode === 'html' && !this.activeMailDetail?.content?.html)
      )
    },

    get showSourceView() {
      return Boolean(this.renderMode === 'source' && this.activeMailDetail?.source_available)
    },

    get contentTextLabel() {
      return this.activeMailDetail?.content_text_label || '提取纯文本失败...'
    },

    get contentSourceLabel() {
      return this.activeMailDetail?.content_source_label || '当前邮件未保存原始 MIME。'
    },

    // --- Batch actions --- //

    toggleMailSelectionByEvent(event) {
      const mailId = this.readMailIdFromEvent(event)
      if (!mailId) return
      const checked = Boolean(event?.target?.checked)
      const mailIdText = String(mailId)
      const selected = new Set(this.selectedIds.map((id) => String(id)))
      if (checked) {
        selected.add(mailIdText)
      } else {
        selected.delete(mailIdText)
      }
      this.selectedIds = Array.from(selected)
      this.refreshMailUiState()
    },

    async deleteMailByEvent(event) {
      const mail = this.findMailById(this.readMailIdFromEvent(event))
      if (!mail) return
      const button = event.currentTarget
      if (button.disabled) return
      button.disabled = true
      try {
        await this.deleteMail(mail)
      } finally {
        button.disabled = false
      }
    },

    async deleteActiveMail() {
      if (this.activeMailDetail) await this.deleteMail(this.activeMailDetail)
    },

    async deleteMail(mail) {
      if (!this.canUseAdminActions) return
      const generation = this.authGeneration
      if (!confirm(`确定删除邮件「${mail.subject || '无主题'}」吗？此操作不可撤销。`)) return
      const id = mail.id
      const list = this.$refs.mailList
      try {
        await this.apiFetch(`/api/admin/messages/${id}`, { method: 'DELETE' })
        if (generation !== this.authGeneration) return
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('删除失败')
        return
      }

      try {
        this.scheduleInboxRefresh()
        this.detailCache.delete(id)
        const index = this.mails.findIndex((item) => item.id === id)
        const wasActive = this.activeMail?.id === id
        if (wasActive) {
          this.clearActiveMailState()
        }
        const listRequestPending = this.isRefreshing || this.mailLoadingMore
        this.removeMailsFromList([id])
        this.refreshMailUiState()
        if (listRequestPending) {
          await this.refetchCurrentMailQuery()
          if (generation !== this.authGeneration) return
        } else if (wasActive && this.mails.length) {
          const next = this.mails[Math.max(0, Math.min(index, this.mails.length - 1))]
          await this.$nextTick()
          if (generation !== this.authGeneration) return
          list.querySelector(`.email-card[data-mail-id="${next.id}"]`)?.focus({ preventScroll: true })
          await this.openMail(next)
          if (generation !== this.authGeneration) return
        }
        await this.refreshStatsAfterMutation()
        if (generation !== this.authGeneration) return
        this.showSuccess('邮件已删除')
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('邮件已删除，但界面更新失败，请刷新列表')
      }
    },

    async deleteSelected() {
      if (!this.canUseAdminActions) return
      const generation = this.authGeneration
      if (!this.selectedIds.length) return

      const ids = this.selectedIds
        .map((id) => parseInt(String(id || ''), 10))
        .filter((id) => Number.isFinite(id) && id > 0)
      if (!ids.length) return
      if (ids.length > MAIL_MUTATION_BATCH_SIZE) {
        this.showError(`每次最多删除 ${MAIL_MUTATION_BATCH_SIZE} 封邮件，请分批删除`)
        return
      }
      if (!confirm(`确定批量删除这 ${ids.length} 封邮件吗？`)) return
      try {
        const result = await this.apiFetch('/api/admin/messages/delete', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        })
        if (generation !== this.authGeneration) return
        await this.resetMailFilters()
        if (generation !== this.authGeneration) return
        await this.refreshStatsAfterMutation()
        if (generation !== this.authGeneration) return
        const missing = Array.isArray(result.missing) ? result.missing : []
        if (missing.length > 0) {
          this.showSuccess(`已删除 ${result.deleted_count} 封，${missing.length} 封已不存在`)
        } else {
          this.showSuccess(`已删除 ${result.deleted_count} 封邮件`)
        }
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('部分删除失败，请重试')
      }
    },

    markSelectedAsRead() {
      if (!this.canUseAdminActions) return
      this.selectedIds.forEach((id) => this.queueMailRead(Number(id)))
      this.clearSelectedIds()
    },

  }
}
