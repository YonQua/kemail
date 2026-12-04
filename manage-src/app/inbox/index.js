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
const ACTION_LINK_PREVIEW_LIMIT = 6
const ACTION_LINK_KEEP_LIMIT = 10
const ACTION_LINK_MIN_SCORE = 6
const MAIL_DETAIL_CACHE_LIMIT = 20
const MAIL_DETAIL_TIMEOUT_MS = 15000
const MAIL_PAGE_SIZE = 50
const MAIL_READ_BATCH_DELAY_MS = 150
const MAIL_READ_INTERVAL_MS = 1100
const MAIL_READ_BATCH_SIZE = 100
export function createDefaultMailQuery() {
  return {
    address: '',
    sender: '',
    query: '',
    sort: 'desc',
    unread: false,
    starred: false,
  }
}

function normalizeMailQuery(query = {}) {
  return {
    address: String(query?.address || '').trim(),
    sender: String(query?.sender || '').trim(),
    query: String(query?.query || '').trim(),
    sort: query?.sort === 'asc' ? 'asc' : 'desc',
    unread: query?.unread === true,
    starred: query?.starred === true,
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

function selectPriorityActionLinks(links) {
  if (!Array.isArray(links) || links.length === 0) return []

  const deduped = []
  const seenUrls = new Set()
  for (const link of links) {
    const safeUrl = String(link?.safe_url || '')
    if (!safeUrl || safeUrl === '#' || seenUrls.has(safeUrl)) continue
    seenUrls.add(safeUrl)
    deduped.push(link)
  }
  if (deduped.length <= ACTION_LINK_KEEP_LIMIT) return deduped

  const scored = deduped
    .map((link, index) => {
      const score = Number(link?.score)
      return {
        link,
        index,
        score: Number.isFinite(score) ? score : 0,
      }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)

  const selected = scored
    .filter((item) => item.score >= ACTION_LINK_MIN_SCORE)
    .slice(0, ACTION_LINK_KEEP_LIMIT)

  if (selected.length >= 2) {
    return selected.map((item) => item.link)
  }

  return scored.slice(0, ACTION_LINK_KEEP_LIMIT).map((item) => item.link)
}

function safeLinkUrl(rawUrl, baseApiUrl) {
  const value = String(rawUrl || '').trim()
  if (!value) return '#'
  try {
    const parsed = new URL(value, baseApiUrl)
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
      return '#'
    }
    return parsed.href
  } catch (_) {
    return '#'
  }
}

function normalizeActionLinkLabel(label, url) {
  const raw = String(label || '').trim()
  if (!raw) return url || '打开链接'
  const compacted = raw
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  if (!compacted) return url || '打开链接'

  const candidates = []
  compacted
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line, lineIndex) => {
      const sentenceParts = line
        .split(/[。！？!?；;]/)
        .map((part) => part.trim())
        .filter(Boolean)
      const baseParts = sentenceParts.length ? sentenceParts : [line]
      baseParts.forEach((part, partIndex) => {
        candidates.push({ text: part, lineIndex, partIndex, tokenIndex: 0 })
        if (/[\u3400-\u9fff]/.test(part) && /\s+/.test(part)) {
          part
            .split(/\s+/)
            .map((token) => token.trim())
            .filter(Boolean)
            .forEach((token, tokenIndex) => {
              candidates.push({ text: token, lineIndex, partIndex, tokenIndex: tokenIndex + 1 })
            })
        }
      })
    })

  let bestText = ''
  let bestScore = Number.NEGATIVE_INFINITY
  for (const candidate of candidates) {
    const text = candidate.text.replace(/[：:，,。！？!?;；、]+$/g, '').trim()
    if (text.length < 2) continue
    let score = 0
    if (/https?:\/\//i.test(text) || /@/.test(text)) score -= 6
    if (!/[\u3400-\u9fffA-Za-z0-9]/.test(text)) score -= 4
    if (text.length <= 18) score += 4
    else if (text.length <= 28) score += 2
    else if (text.length <= 40) score += 1
    else score -= 2

    const cjkCount = (text.match(/[\u3400-\u9fff]/g) || []).length
    const cjkRatio = cjkCount / text.length
    if (cjkRatio > 0.6 && !/\s/.test(text)) score += 2
    if (cjkRatio > 0.6 && /\s/.test(text)) score -= 1
    score -= candidate.lineIndex * 0.6
    score -= candidate.partIndex * 0.2
    score -= candidate.tokenIndex * 0.1

    if (score > bestScore) {
      bestScore = score
      bestText = text
    }
  }

  if (!bestText) bestText = compacted.split('\n')[0] || ''
  if (!bestText) return url || '打开链接'
  if (bestText.length > 24) return bestText.slice(0, 24).trimEnd() + '…'
  return bestText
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
    totalCount: Number(pageInfo.total_count || 0),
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
    resetInboxPaginationState() {
      this.mailLoadingMore = false
      this.mailNextCursor = ''
      this.mailHasMore = false
      this.mailListReachedEnd = false
      this.mailRequestToken += 1
      this.isRefreshing = false
      this.mailServerTotal = 0
      this.refreshHint = ''
      if (this.refreshHintTimer) {
        clearTimeout(this.refreshHintTimer)
        this.refreshHintTimer = null
      }
    },

    resetInboxQueryState() {
      this.mails = []
      this.mailQueryDraft = createDefaultMailQuery()
      this.mailQueryApplied = createDefaultMailQuery()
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
    mailQueryDraft: createDefaultMailQuery(),
    mailQueryApplied: createDefaultMailQuery(),
    selectedIds: [],
    isRefreshing: false,
    mailLoadingMore: false,
    mailNextCursor: '',
    mailHasMore: false,
    mailListReachedEnd: false,
    mailRequestToken: 0,
    refreshHint: '',
    refreshHintTimer: null,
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
    showAllActionLinks: false,

    updateSearchAddress(event) {
      this.mailQueryDraft.address = String(event?.target?.value || '')
    },

    updateFilterKeyword(event) {
      this.mailQueryDraft.query = String(event?.target?.value || '')
    },

    updateSortOrder(event) {
      this.mailQueryDraft.sort = String(event?.target?.value || 'desc') === 'asc' ? 'asc' : 'desc'
      this.applyMailFilters()
    },

    async applyMailFilters() {
      const nextQuery = normalizeMailQuery(this.mailQueryDraft)
      this.mailQueryDraft = { ...nextQuery }
      this.mailQueryApplied = { ...nextQuery }
      this.clearActiveMailState()
      this.clearSelectedIds()
      await this.fetchMails()
    },

    async resetMailQueryToInbox(options = {}) {
      const nextQuery = createDefaultMailQuery()
      if (options.preserveSort === true) {
        nextQuery.sort = this.mailQueryApplied.sort
      }
      this.mailQueryDraft = { ...nextQuery }
      this.mailQueryApplied = { ...nextQuery }
      this.clearActiveMailState()
      this.clearSelectedIds()
      await this.fetchMails()
    },

    buildMailListRequestPath(options = {}) {
      const query = this.mailQueryApplied
      const params = new URLSearchParams()
      params.set('limit', String(options.limit || MAIL_PAGE_SIZE))
      if (query.address) {
        params.set('address', query.address)
      }
      if (query.sender) params.set('sender', query.sender)
      if (query.query) {
        params.set('q', query.query)
      }
      if (query.unread) {
        params.set('unread', '1')
      }
      if (query.starred) {
        params.set('starred', '1')
      }
      if (query.sort) {
        params.set('sort', query.sort)
      }
      if (options.cursor) {
        params.set('cursor', options.cursor)
      }
      return `/api/admin/messages?${params.toString()}`
    },

    applyMailListResponse(data, options = {}) {
      if (typeof data?.permissions?.admin === 'boolean') {
        this.adminAccessAvailable = data.permissions.admin
      }

      const pageInfo = normalizeMailPageInfo(data)
      const messages = Array.isArray(data?.messages) ? data.messages : []
      // Merge reads confirmed since the last full refresh so older responses cannot undo them.
      const decorated = messages.map((mail) => this.decorateMailSummary(
        this.confirmedMailReadIds.has(mail.id) ? { ...mail, is_read: 1 } : mail
      ))

      this.mailServerTotal = pageInfo.totalCount
      this.mailNextCursor = pageInfo.nextCursor
      this.mailHasMore = pageInfo.hasMore
      if (!options.append && this.selectedIds.length) {
        this.selectedIds = []
      }
      this.mails = options.append ? mergeMailSummaries(this.mails, decorated) : decorated
      this.syncActiveMailReference()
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

    async fetchMails() {
      this.cancelDetailRequest()
      this.detailCache.clear()
      this.confirmedMailReadIds.clear()
      this.isRefreshing = true
      this.mailLoadingMore = false
      this.mailListReachedEnd = false
      if (this.refreshHintTimer) {
        clearTimeout(this.refreshHintTimer)
        this.refreshHintTimer = null
      }
      const requestToken = ++this.mailRequestToken
      const refreshStartedAt = Date.now()
      this.refreshHint = '刷新中...'
      try {
        const data = await this.apiFetch(this.buildMailListRequestPath())
        if (requestToken !== this.mailRequestToken) return
        this.applyMailListResponse(data, { append: false })
        const elapsed = Date.now() - refreshStartedAt
        if (elapsed < 300) {
          await new Promise((resolve) => setTimeout(resolve, 300 - elapsed))
        }
        if (requestToken !== this.mailRequestToken) return
        this.refreshHint = '已刷新'
        this.refreshHintTimer = setTimeout(() => {
          this.refreshHint = ''
          this.refreshHintTimer = null
        }, 1500)
      } catch (e) {
        if (requestToken !== this.mailRequestToken) return
        this.refreshHint = '刷新失败'
        this.refreshHintTimer = setTimeout(() => {
          this.refreshHint = ''
          this.refreshHintTimer = null
        }, 2000)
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

      const requestToken = ++this.mailRequestToken
      this.mailLoadingMore = true
      try {
        const data = await this.apiFetch(
          this.buildMailListRequestPath({
            cursor: this.mailNextCursor,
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

    get hasAppliedMailFilters() {
      const query = this.mailQueryApplied
      return Boolean(query.address || query.sender || query.query || query.unread || query.starred)
    },

    toggleUnreadFilter() {
      this.mailQueryDraft.unread = !this.mailQueryDraft.unread
      this.applyMailFilters()
    },
    toggleStarFilter() {
      this.mailQueryDraft.starred = !this.mailQueryDraft.starred
      this.applyMailFilters()
    },
    get unreadFilterButtonClass() {
      return { 'btn-primary': this.mailQueryApplied.unread }
    },
    get starFilterButtonClass() {
      return { 'btn-primary': this.mailQueryApplied.starred }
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
      return this.hasAppliedMailFilters ? '没有匹配当前筛选条件的邮件' : '没有找到邮件'
    },
    get batchActionsClass() {
      return { 'is-hidden': !this.hasSelectedIds }
    },
    get globalNoticeClass() {
      return {
        'is-hidden': !this.globalNotice,
        success: this.globalNoticeTone === 'success',
        error: this.globalNoticeTone !== 'success',
      }
    },
    isAllVisibleSelected() {
      const visibleIds = this.mails.map((m) => String(m.id))
      if (!visibleIds.length) return false
      const selected = new Set(this.selectedIds.map((id) => String(id)))
      return visibleIds.every((id) => selected.has(id))
    },
    get selectAllButtonClass() {
      return { 'btn-primary': this.isAllVisibleSelected() }
    },
    get selectAllButtonLabel() {
      return this.isAllVisibleSelected() ? '取消全选' : '全选当前'
    },
    get refreshButtonLabel() {
      return this.isRefreshing ? '刷新中...' : '刷新列表'
    },
    get refreshHintClass() {
      return { visible: Boolean(this.refreshHint) }
    },
    clearSelectedIds() {
      this.selectedIds = []
      this.refreshMailUiState()
    },
    toggleSelectAllVisible() {
      const visibleIds = this.mails.map((m) => String(m.id))
      if (!visibleIds.length) return
      const selected = new Set(this.selectedIds.map((id) => String(id)))
      const allSelected = visibleIds.every((id) => selected.has(id))
      if (allSelected) {
        this.selectedIds = this.selectedIds.filter((id) => !visibleIds.includes(String(id)))
      } else {
        visibleIds.forEach((id) => selected.add(id))
        this.selectedIds = Array.from(selected)
      }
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
      const senderName = this.extractName(mail.sender)
      const initial = senderName && senderName !== '-' ? senderName.charAt(0).toUpperCase() : '?'
      return {
        ...mail,
        sender_name: senderName,
        received_label: this.formatDate(mail.received_at),
        subject_label: mail?.subject || '无主题',
        delete_label: `删除邮件：${mail?.subject || '无主题'}`,
        preview_label: mail?.preview || '暂无预览文本...',
        avatar_initial: initial,
        avatar_class: this.getAvatarToneClass(mail.sender),
        card_class: {},
        star_button_class: {},
        star_fill: 'none',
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

      const rawActionLinks = Array.isArray(detail?.artifacts?.links)
        ? detail.artifacts.links.map((link) => ({
            ...link,
            label_text: normalizeActionLinkLabel(link?.label, link?.url),
            safe_url: safeLinkUrl(link?.url, this.baseApiUrl),
          }))
        : []
      const actionLinks = selectPriorityActionLinks(rawActionLinks)

      return {
        ...detail,
        attachments,
        action_links: actionLinks,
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
        const starred = Boolean(mail.is_starred)
        if (mail.star_button_class?.starred !== starred) {
          mail.star_button_class = { starred }
        }
        mail.star_fill = mail.is_starred ? 'currentColor' : 'none'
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
      this.showAllActionLinks = false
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

    get detailSenderAddress() {
      const sender = String(this.activeMailDetail?.sender || '').trim()
      return sender.match(/<([^<>]+)>/)?.[1]?.trim() || sender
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
      if (!address || !['address', 'sender'].includes(field)) return
      this.mailQueryDraft = { ...createDefaultMailQuery(), sort: this.mailQueryApplied.sort, [field]: address }
      await this.applyMailFilters()
    },

    async clearSenderFilter() {
      this.mailQueryDraft = { ...this.mailQueryApplied, sender: '' }
      await this.applyMailFilters()
    },

    showMailDetail(detail) {
      // Content is cached; mutable flags follow the current list and confirmed writes.
      detail.is_read = Boolean(this.activeMail.is_read || this.confirmedMailReadIds.has(detail.id))
      detail.is_starred = this.activeMail.is_starred
      this.activeMailDetail = detail
      this.showAllActionLinks = false
      this.renderMode = detail.content?.html ? 'html' : 'text'
      this.resetDetailScroll()
    },

    async openMail(mail) {
      this.isMobileDrawerOpen = true
      if (this.activeMail?.id === mail.id && this.detailLoading) return

      this.cancelDetailRequest()
      const previousMail = this.activeMail
      this.activeMail = this.findMailById(mail.id) || mail
      this.queueMailRead(mail.id)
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
      const ids = [...this.pendingMailReadIds].slice(0, MAIL_READ_BATCH_SIZE)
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

    get hasActionLinks() {
      return Boolean(this.actionLinks.length)
    },

    get actionLinks() {
      return Array.isArray(this.activeMailDetail?.action_links)
        ? this.activeMailDetail.action_links
        : []
    },

    get hasOverflowActionLinks() {
      return this.actionLinks.length > ACTION_LINK_PREVIEW_LIMIT
    },

    get visibleActionLinks() {
      if (this.showAllActionLinks || !this.hasOverflowActionLinks) return this.actionLinks
      return this.actionLinks.slice(0, ACTION_LINK_PREVIEW_LIMIT)
    },

    get toggleActionLinksLabel() {
      if (this.showAllActionLinks) return '收起快捷操作点'
      const extraCount = this.actionLinks.length - ACTION_LINK_PREVIEW_LIMIT
      return `显示更多 (${extraCount})`
    },

    toggleActionLinksExpand() {
      if (!this.hasOverflowActionLinks) return
      this.showAllActionLinks = !this.showAllActionLinks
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

    async toggleStarByEvent(event) {
      const mailId = this.readMailIdFromEvent(event)
      if (!mailId) return
      const mail = this.findMailById(mailId)
      if (!mail) return
      await this.toggleStar(mail)
    },

    async toggleStar(mail) {
      const generation = this.authGeneration
      if (!this.canUseAdminActions) {
        this.showError('当前密钥为只读，无法修改星标')
        return
      }
      const nextStar = !mail.is_starred
      const id = mail.id
      try {
        await this.apiFetch('/api/admin/messages/star', {
          method: 'PUT',
          body: JSON.stringify({ ids: [id], starred: nextStar ? 1 : 0 }),
        })
        if (generation !== this.authGeneration) return
        if (this.activeMailDetail && this.activeMailDetail.id === id) {
          this.activeMailDetail.is_starred = nextStar
        }
        await this.refetchCurrentMailQuery()
        if (generation !== this.authGeneration) return
        await this.refreshStatsAfterMutation()
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('星标修改失败')
      }
    },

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
      if (!confirm(`确定批量删除这 ${this.selectedIds.length} 封邮件吗？`)) return

      const ids = this.selectedIds
        .map((id) => parseInt(String(id || ''), 10))
        .filter((id) => Number.isFinite(id) && id > 0)
      if (!ids.length) return
      try {
        const result = await this.apiFetch('/api/admin/messages/delete', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        })
        if (generation !== this.authGeneration) return
        const deleted =
          Array.isArray(result.deleted) && result.deleted.length > 0 ? result.deleted : ids
        const deletedIds = new Set(deleted.map((id) => Number(id)))
        if (this.activeMail && deletedIds.has(this.activeMail.id)) {
          this.clearActiveMailState()
        }
        await this.resetMailQueryToInbox({ preserveSort: true })
        if (generation !== this.authGeneration) return
        await this.refreshStatsAfterMutation()
        if (generation !== this.authGeneration) return
        const missing = Array.isArray(result.missing) ? result.missing : []
        if (missing.length > 0) {
          this.showSuccess(`已删除 ${deletedIds.size} 封，${missing.length} 封已不存在`)
        } else {
          this.showSuccess(`已删除 ${deletedIds.size} 封邮件`)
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
