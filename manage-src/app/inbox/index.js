import { createInboxListState } from './list.js'
import { createInboxReaderState } from './reader.js'
import { createInboxRefreshState } from './refresh.js'

function mergeInboxSlices(target, slices) {
  for (const slice of slices) {
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(slice))) {
      if (Object.hasOwn(target, key)) throw new Error(`Duplicate inbox binding: ${key}`)
      Object.defineProperty(target, key, descriptor)
    }
  }
  return target
}

export function createInboxState() {
  const inbox = {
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
  }

  return mergeInboxSlices(inbox, [
    createInboxListState(),
    createInboxReaderState(),
    createInboxRefreshState(),
  ])
}
