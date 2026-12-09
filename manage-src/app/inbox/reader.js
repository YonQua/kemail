import { MAIL_MUTATION_BATCH_SIZE, SEARCH_QUERY_FIELDS } from './list.js'

const MAIL_DETAIL_CACHE_LIMIT = 20
const MAIL_DETAIL_TIMEOUT_MS = 15000
const MAIL_READ_BATCH_DELAY_MS = 150
const MAIL_READ_INTERVAL_MS = 1100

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

export function extractMailAddress(value) {
  const text = String(value || '').trim()
  return text.match(/<([^<>]+)>/)?.[1]?.trim() || text
}

export function buildReaderAddress(value, address, original) {
  return {
    value: original || value,
    address: original || address,
  }
}

export function getSafeHtmlDocument(htmlStr) {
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

export function compactBodyTextValue(text) {
  const raw = String(text || '')
  const cleaned = raw.trim()
  return cleaned || '提取纯文本失败...'
}

export function createInboxReaderState() {
  return {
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

    resetDetailScroll() {
      requestAnimationFrame(() => {
        const container = document.querySelector('.detail-body')
        if (container) container.scrollTop = 0
      })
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
  }
}
