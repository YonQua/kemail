export const MAIL_PAGE_SIZE = 50
export const MAIL_MUTATION_BATCH_SIZE = 100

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

export const SEARCH_FILTER_LABELS = {
  from: '发件人',
  to: '收件人',
  subject: '主题',
}
export const SEARCH_QUERY_FIELDS = Object.keys(SEARCH_FILTER_LABELS)

export const SEARCH_TEXT_FIELDS = ['query', ...SEARCH_QUERY_FIELDS]

export function normalizeSearchText(query = {}) {
  return Object.fromEntries(SEARCH_TEXT_FIELDS.map((field) => [field, String(query[field] || '').trim()]))
}

export function normalizeMailQuery(query = {}) {
  return {
    ...normalizeSearchText(query),
    sort: query.sort === 'asc' ? 'asc' : 'desc',
    unread: query.unread === true,
    tagId: String(query.tagId || ''),
    recipientDomain: query.recipientDomain || '',
  }
}

export function normalizeMailPageInfo(data = {}) {
  const pageInfo = data?.page_info || {}
  return {
    count: Number(pageInfo.count || 0),
    totalCount: pageInfo.total_count,
    hasMore: pageInfo.has_more === true,
    nextCursor: String(pageInfo.next_cursor || ''),
  }
}

export function mergeMailSummaries(existing = [], incoming = []) {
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

export function buildMailListRequestPath(query, options = {}) {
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
}

export function createInboxListState() {
  return {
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
    mailListFailed: false,

    resetInboxPaginationState() {
      this.pauseInboxRefresh()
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

    buildMailListRequestPath(options) {
      return buildMailListRequestPath(this.mailQueryApplied, options)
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

    findMailById(id) {
      return this.mails.find((mail) => mail.id === id) || null
    },

    readMailIdFromEvent(event) {
      const rawId = event?.currentTarget?.dataset?.mailId || ''
      const id = Number.parseInt(rawId, 10)
      return Number.isFinite(id) && id > 0 ? id : null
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
