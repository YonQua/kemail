
function createDefaults() {
  return {
    managedDomains: [],
    domainsLoading: false,
    domainsSyncing: false,
    generatedEmail: '',
    generatedDomain: '',
    generatedIssuedAt: '',
    addressGenerating: false,
    generatedAddressCopyState: 'idle',
    domainSearchQuery: '',
    domainIssuableFilter: 'all',
    selectedDomainZoneIds: [],
    domainsBatchUpdating: false,
  }
}

export function createDomainsState() {
  return {
    resetDomainsState() {
      Object.assign(this, createDefaults())
      if (this.generatedAddressCopyTimer) {
        clearTimeout(this.generatedAddressCopyTimer)
        this.generatedAddressCopyTimer = null
      }
    },

    ...createDefaults(),
    generatedAddressCopyTimer: null,
    // --- Managed Domains --- //

    decorateManagedDomain(domain) {
      const normalizedStatus = String(domain?.zone_status || '')
        .trim()
        .toLowerCase()
      const syncLabel = domain?.last_synced_at
        ? this.formatDateFull(domain.last_synced_at)
        : '未同步'
      const issuableEnabled = domain?.issuable_enabled ? 1 : 0

      const zoneId = String(domain?.zone_id || '')

      return {
        ...domain,
        zone_id: zoneId,
        is_selected: this.selectedDomainZoneIds.includes(zoneId),
        zone_status_label: normalizedStatus || 'unknown',
        zone_status_class: normalizedStatus === 'active' ? 'chip-green' : 'chip-gray',
        issuable_enabled: issuableEnabled,
        issuable_label: issuableEnabled ? '已启用发放' : '未启用发放',
        issuable_class: issuableEnabled ? 'chip-green' : 'chip-gray',
        sync_label: syncLabel,
        action_label: issuableEnabled ? '停用发放' : '启用发放',
        action_class: issuableEnabled ? 'btn-danger' : 'btn-primary',
      }
    },

    setManagedDomains(domains) {
      this.managedDomains = (Array.isArray(domains) ? domains : []).map((domain) =>
        this.decorateManagedDomain(domain)
      )
      this.syncSelectedManagedDomains()
    },

    findManagedDomainByZoneId(zoneId) {
      return this.managedDomains.find((domain) => domain.zone_id === zoneId) || null
    },

    replaceManagedDomain(updatedDomain) {
      const nextDomains = this.managedDomains.map((domain) =>
        domain.zone_id === updatedDomain.zone_id
          ? this.decorateManagedDomain(updatedDomain)
          : domain
      )
      this.managedDomains = nextDomains
      this.syncSelectedManagedDomains()
    },

    syncSelectedManagedDomains() {
      const existingZoneIds = new Set(this.managedDomains.map((domain) => domain.zone_id))
      this.selectedDomainZoneIds = this.selectedDomainZoneIds.filter((zoneId) =>
        existingZoneIds.has(zoneId)
      )
      const selectedZoneIds = new Set(this.selectedDomainZoneIds)
      this.managedDomains = this.managedDomains.map((domain) => ({
        ...domain,
        is_selected: selectedZoneIds.has(domain.zone_id),
      }))
    },

    async fetchManagedDomains(options = {}) {
      const generation = this.authGeneration
      this.domainsLoading = true
      try {
        const data = await this.apiFetch('/api/admin/domains')
        if (generation !== this.authGeneration) return
        this.setManagedDomains(data.domains || [])
      } catch (e) {
        if (generation !== this.authGeneration) return
        if (e.message === 'Admin access required') {
          this.adminAccessAvailable = false
          this.managedDomains = []
          if (options.silentForbidden) return
        }
        this.showError('域名池加载失败: ' + e.message)
      } finally {
        if (generation === this.authGeneration) {
          this.domainsLoading = false
        }
      }
    },

    async syncManagedDomains() {
      const generation = this.authGeneration
      if (this.domainsSyncing) return
      this.domainsSyncing = true
      try {
        const data = await this.apiFetch('/api/admin/domains/sync', {
          method: 'POST',
        })
        if (generation !== this.authGeneration) return
        this.setManagedDomains(data.domains || [])
        this.showSuccess(`域名同步完成，共 ${data.synced_count || 0} 个 Zone`)
      } catch (e) {
        if (generation !== this.authGeneration) return
        if (e.message === 'Admin access required') {
          this.adminAccessAvailable = false
          this.managedDomains = []
          return
        }
        this.showError('域名同步失败: ' + e.message)
      } finally {
        if (generation === this.authGeneration) {
          this.domainsSyncing = false
        }
      }
    },

    updateDomainSearchQuery(event) {
      this.domainSearchQuery = String(event?.target?.value || '')
    },

    setDomainIssuableFilter(nextFilter) {
      this.domainIssuableFilter = ['all', 'enabled', 'disabled'].includes(nextFilter)
        ? nextFilter
        : 'all'
    },

    showAllManagedDomains() {
      this.setDomainIssuableFilter('all')
    },

    showEnabledManagedDomains() {
      this.setDomainIssuableFilter('enabled')
    },

    showDisabledManagedDomains() {
      this.setDomainIssuableFilter('disabled')
    },

    async toggleDomainIssuableByEvent(event) {
      const zoneId = String(event?.currentTarget?.dataset?.zoneId || '')
      if (!zoneId) return
      const domain = this.findManagedDomainByZoneId(zoneId)
      if (!domain) return
      await this.toggleDomainIssuable(domain)
    },

    async toggleDomainIssuable(domain) {
      const generation = this.authGeneration
      if (!this.canUseAdminActions) {
        this.showError('当前密钥为只读，无法修改域名发放状态')
        return
      }
      const nextIssuableEnabled = domain.issuable_enabled ? 0 : 1
      try {
        const data = await this.apiFetch(
          `/api/admin/domains/${encodeURIComponent(domain.zone_id)}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              issuable_enabled: nextIssuableEnabled,
              note: domain.note || '',
            }),
          }
        )
        if (generation !== this.authGeneration) return
        if (data?.domain) {
          this.replaceManagedDomain(data.domain)
        }
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('域名发放状态更新失败: ' + e.message)
      }
    },

    toggleManagedDomainSelectionByEvent(event) {
      const zoneId = String(event?.target?.dataset?.zoneId || '')
      if (!zoneId) return

      const checked = Boolean(event?.target?.checked)
      const nextSelected = new Set(this.selectedDomainZoneIds)
      if (checked) {
        nextSelected.add(zoneId)
      } else {
        nextSelected.delete(zoneId)
      }
      this.selectedDomainZoneIds = Array.from(nextSelected)
      this.syncSelectedManagedDomains()
    },

    clearSelectedManagedDomains() {
      this.selectedDomainZoneIds = []
      this.syncSelectedManagedDomains()
    },

    isAllVisibleManagedDomainsSelected() {
      const visibleZoneIds = this.filteredManagedDomains.map((domain) => domain.zone_id)
      if (!visibleZoneIds.length) return false

      const selectedZoneIds = new Set(this.selectedDomainZoneIds)
      return visibleZoneIds.every((zoneId) => selectedZoneIds.has(zoneId))
    },

    toggleSelectAllVisibleManagedDomains() {
      const visibleZoneIds = this.filteredManagedDomains.map((domain) => domain.zone_id)
      if (!visibleZoneIds.length) return

      const nextSelected = new Set(this.selectedDomainZoneIds)
      const allSelected = visibleZoneIds.every((zoneId) => nextSelected.has(zoneId))
      if (allSelected) {
        visibleZoneIds.forEach((zoneId) => nextSelected.delete(zoneId))
      } else {
        visibleZoneIds.forEach((zoneId) => nextSelected.add(zoneId))
      }
      this.selectedDomainZoneIds = Array.from(nextSelected)
      this.syncSelectedManagedDomains()
    },

    async setSelectedManagedDomainsIssuable(issuableEnabled) {
      const generation = this.authGeneration
      if (this.domainsBatchUpdating || !this.selectedDomainZoneIds.length) return
      if (!this.canUseAdminActions) {
        this.showError('当前密钥为只读，无法批量修改域名发放状态')
        return
      }

      this.domainsBatchUpdating = true
      try {
        const data = await this.apiFetch('/api/admin/domains/batch', {
          method: 'POST',
          body: JSON.stringify({
            zone_ids: this.selectedDomainZoneIds,
            issuable_enabled: issuableEnabled ? 1 : 0,
          }),
        })
        if (generation !== this.authGeneration) return
        this.clearSelectedManagedDomains()
        await this.fetchManagedDomains()
        if (generation !== this.authGeneration) return
        this.showSuccess(
          `已${issuableEnabled ? '启用' : '停用'} ${data?.updated_count || 0} 个域名发放状态`
        )
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError(`批量${issuableEnabled ? '启用' : '停用'}失败: ${e.message}`)
      } finally {
        if (generation === this.authGeneration) {
          this.domainsBatchUpdating = false
        }
      }
    },

    async enableSelectedManagedDomains() {
      await this.setSelectedManagedDomainsIssuable(1)
    },

    async disableSelectedManagedDomains() {
      await this.setSelectedManagedDomainsIssuable(0)
    },

    async generateManagedAddress() {
      const generation = this.authGeneration
      if (this.addressGenerating) return
      this.addressGenerating = true
      try {
        const data = await this.apiFetch('/api/mailboxes', {
          method: 'POST',
        })
        if (generation !== this.authGeneration) return
        const mailbox = data?.mailbox || {}
        const generatedEmail = String(mailbox?.address || '').trim()
        if (!generatedEmail) {
          throw new Error('服务端未返回完整邮箱地址')
        }
        this.generatedEmail = generatedEmail
        this.generatedDomain = String(mailbox?.domain || generatedEmail.split('@')[1] || '')
        this.generatedIssuedAt = String(mailbox?.issued_at || '')
        this.generatedAddressCopyState = 'idle'
        if (this.generatedAddressCopyTimer) {
          clearTimeout(this.generatedAddressCopyTimer)
          this.generatedAddressCopyTimer = null
        }
        this.scrollGeneratedAddressCardIntoView()
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.showError('生成邮箱失败: ' + e.message)
      } finally {
        if (generation === this.authGeneration) {
          this.addressGenerating = false
        }
      }
    },

    copyTextToClipboard(value) {
      const text = String(value || '')
      if (!text) return Promise.reject(new Error('Empty clipboard text'))

      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text)
      }

      return new Promise((resolve, reject) => {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.setAttribute('readonly', 'readonly')
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        textarea.style.pointerEvents = 'none'
        document.body.appendChild(textarea)
        textarea.select()

        try {
          const success = document.execCommand('copy')
          document.body.removeChild(textarea)
          if (!success) {
            reject(new Error('Copy command rejected'))
            return
          }
          resolve()
        } catch (error) {
          document.body.removeChild(textarea)
          reject(error)
        }
      })
    },

    async copyGeneratedAddress() {
      const generation = this.authGeneration
      if (!this.generatedEmail) return

      try {
        await this.copyTextToClipboard(this.generatedEmail)
        if (generation !== this.authGeneration) return
        this.generatedAddressCopyState = 'done'
        if (this.generatedAddressCopyTimer) {
          clearTimeout(this.generatedAddressCopyTimer)
        }
        this.generatedAddressCopyTimer = setTimeout(() => {
          this.generatedAddressCopyState = 'idle'
          this.generatedAddressCopyTimer = null
        }, 1800)
      } catch (e) {
        if (generation !== this.authGeneration) return
        this.generatedAddressCopyState = 'failed'
        this.showError('复制邮箱失败，请手动复制')
        if (this.generatedAddressCopyTimer) {
          clearTimeout(this.generatedAddressCopyTimer)
        }
        this.generatedAddressCopyTimer = setTimeout(() => {
          this.generatedAddressCopyState = 'idle'
          this.generatedAddressCopyTimer = null
        }, 1800)
      }
    },

    scrollGeneratedAddressCardIntoView() {
      this.$nextTick(() => {
        const card = document.querySelector('.generated-address-card')
        if (!card) return
        card.scrollIntoView({ block: 'start', behavior: 'smooth' })
      })
    },

    selectTextByEvent(event) {
      const target = event?.target
      if (!target || typeof target.select !== 'function') return
      target.select()
    },

    async useGeneratedAddressInInbox() {
      if (!this.generatedEmail) return
      this.mailQueryDraft = {
        ...createDefaultMailQuery(),
        address: this.generatedEmail,
        sort: this.mailQueryApplied.sort,
      }
      this.switchTab('inbox')
      await this.applyMailFilters()
    },

    get domainSyncButtonLabel() {
      return this.domainsSyncing ? '同步中...' : '同步 Cloudflare Zone'
    },

    get generateAddressButtonLabel() {
      return this.addressGenerating ? '生成中...' : '生成完整邮箱'
    },

    get generateAddressButtonDisabled() {
      return this.addressGenerating || !this.hasIssuableDomains
    },

    get showManagedDomainsLocked() {
      return !this.canUseAdminActions && !this.domainsLoading
    },

    get showManagedDomainsTable() {
      return this.canUseAdminActions && this.managedDomains.length > 0
    },

    get showManagedDomainsEmpty() {
      return this.canUseAdminActions && !this.domainsLoading && this.managedDomains.length === 0
    },

    get hasIssuableDomains() {
      return this.managedDomains.some(
        (domain) => domain.issuable_enabled && domain.zone_status_label === 'active'
      )
    },

    get managedDomainsSummaryLabel() {
      if (this.domainsLoading) return '正在加载域名池...'
      if (!this.canUseAdminActions) return '当前密钥为只读，域名管理功能已锁定'
      const total = this.managedDomains.length
      const issuable = this.managedDomains.filter((domain) => domain.issuable_enabled).length
      const visible = this.filteredManagedDomains.length
      if (visible !== total) {
        return `显示 ${visible} / ${total} 个域名，已启用 ${issuable} 个`
      }
      return `共 ${total} 个域名，已启用 ${issuable} 个`
    },

    get generatedAddressAvailable() {
      return Boolean(this.generatedEmail)
    },

    get showGeneratedAddressCard() {
      return this.generatedAddressAvailable
    },

    get generatedAddressMetaLabel() {
      const issuedAt = this.generatedIssuedAt ? this.formatDateFull(this.generatedIssuedAt) : '-'
      return `${this.generatedDomain || '-'} · 生成时间 ${issuedAt}`
    },

    get generatedAddressCopyLabel() {
      if (this.generatedAddressCopyState === 'done') return '已复制'
      if (this.generatedAddressCopyState === 'failed') return '复制失败'
      return '复制'
    },

    get filteredManagedDomains() {
      let domains = this.managedDomains
      const query = this.domainSearchQuery.trim().toLowerCase()
      if (query) {
        domains = domains.filter((domain) => {
          const domainName = String(domain?.domain || '').toLowerCase()
          const zoneId = String(domain?.zone_id || '').toLowerCase()
          return domainName.includes(query) || zoneId.includes(query)
        })
      }

      if (this.domainIssuableFilter === 'enabled') {
        domains = domains.filter((domain) => domain.issuable_enabled)
      } else if (this.domainIssuableFilter === 'disabled') {
        domains = domains.filter((domain) => !domain.issuable_enabled)
      }

      return domains
    },

    get hasSelectedManagedDomains() {
      return this.selectedDomainZoneIds.length > 0
    },

    get selectedManagedDomainsCount() {
      return this.selectedDomainZoneIds.length
    },

    get domainFilterAllButtonClass() {
      return { 'btn-primary': this.domainIssuableFilter === 'all' }
    },

    get domainFilterEnabledButtonClass() {
      return { 'btn-primary': this.domainIssuableFilter === 'enabled' }
    },

    get domainFilterDisabledButtonClass() {
      return { 'btn-primary': this.domainIssuableFilter === 'disabled' }
    },

    get domainSelectAllButtonClass() {
      return { 'btn-primary': this.isAllVisibleManagedDomainsSelected() }
    },

    get domainSelectAllButtonLabel() {
      return this.isAllVisibleManagedDomainsSelected() ? '取消全选' : '全选当前'
    },

    get domainsBatchActionsClass() {
      return { 'is-hidden': !this.hasSelectedManagedDomains }
    },

    get batchEnableDomainsLabel() {
      return this.domainsBatchUpdating ? '处理中...' : '批量启用发放'
    },

    get batchDisableDomainsLabel() {
      return this.domainsBatchUpdating ? '处理中...' : '批量停用发放'
    },

  }
}
