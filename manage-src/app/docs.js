
function createDefaults() {
  return {
    docsMode: 'public',
    docsLoading: false,
    docsError: '',
    docsSpecs: {
      public: null,
      admin: null,
    },
    docsRenderedMode: '',
  }
}

export function createDocsState() {
  return {
    resetDocsState() {
      Object.assign(this, createDefaults())
      this.docsRequestToken += 1
      const docsRoot = this.$refs?.docsRoot
      if (docsRoot) docsRoot.innerHTML = ''
    },

    ...createDefaults(),
    docsRequestToken: 0,
    async fetchDocsSpec(mode) {
      const path = mode === 'admin' ? '/api/admin/openapi' : '/api-docs-spec.json'
      return this.apiFetch(path, {
        headers: {
          Accept: 'application/json',
        },
      })
    },

    async ensureDocsModeLoaded(mode = this.docsMode) {
      if (mode === 'admin' && !this.canUseAdminActions) {
        this.docsMode = 'public'
        this.showError('当前密钥为只读，无法查看内部接口文档')
        mode = 'public'
      }

      const requestToken = ++this.docsRequestToken
      this.docsLoading = true
      this.docsError = ''

      try {
        if (!this.docsSpecs[mode]) {
          const spec = await this.fetchDocsSpec(mode)
          if (requestToken !== this.docsRequestToken) return
          this.docsSpecs[mode] = spec
        }
        await this.renderDocsMode(mode, requestToken)
        if (requestToken !== this.docsRequestToken) return
      } catch (e) {
        if (requestToken !== this.docsRequestToken) return
        this.docsRenderedMode = ''
        this.docsError = `文档加载失败: ${e.message}`
        const docsRoot = this.$refs?.docsRoot
        if (docsRoot) docsRoot.innerHTML = ''
        this.showError(this.docsError)
      } finally {
        if (requestToken !== this.docsRequestToken) return
        this.docsLoading = false
      }
    },

    async renderDocsMode(mode = this.docsMode, requestToken = this.docsRequestToken) {
      const spec = this.docsSpecs[mode]
      if (!spec) return

      await new Promise((resolve) => this.$nextTick(resolve))
      if (requestToken !== this.docsRequestToken) return
      const docsRoot = this.$refs?.docsRoot
      if (!docsRoot) return

      if (!window.KemailDocsView || typeof window.KemailDocsView.renderInto !== 'function') {
        throw new Error('文档渲染器未加载')
      }

      window.KemailDocsView.renderInto(docsRoot, spec, {
        embedded: true,
        mode,
        serverUrl: this.baseApiUrl,
        machineHref: mode === 'admin' ? '' : '/openapi.json',
        machineLabel: mode === 'admin' ? '' : '/openapi.json',
        title: mode === 'admin' ? '内部接口文档' : '公开接口文档',
        description: spec?.info?.description || '',
      })
      if (requestToken !== this.docsRequestToken) return
      this.docsRenderedMode = mode
    },

    async showDocsTab() {
      this.switchTab('docs')
      await this.ensureDocsModeLoaded(this.docsMode)
    },

    async showDocsPublicMode() {
      this.docsMode = 'public'
      if (!this.isDocsTab) {
        await this.showDocsTab()
        return
      }
      await this.ensureDocsModeLoaded('public')
    },

    async showDocsAdminMode() {
      if (!this.canUseAdminActions) {
        this.showError('当前密钥为只读，无法查看内部接口文档')
        return
      }
      this.docsMode = 'admin'
      if (!this.isDocsTab) {
        await this.showDocsTab()
        return
      }
      await this.ensureDocsModeLoaded('admin')
    },

    get docsSummaryLabel() {
      if (this.docsLoading) return '正在准备文档...'
      if (this.docsMode === 'admin') return '当前查看内部接口文档'
      return '当前查看公开主链接口文档'
    },

    get docsSubnoteLabel() {
      if (this.docsMode === 'admin') {
        return '内部接口文档包含公开主链、调试回溯和后台能力，仅管理员密钥可见。'
      }
      return '公开接口文档只保留推荐给第三方自动化与 AI 的主链能力；机器契约继续单独保留。'
    },

    get docsPublicModeButtonClass() {
      return {
        'btn-primary': this.docsMode === 'public',
        'btn-secondary': this.docsMode !== 'public',
      }
    },

    get showDocsMachineLink() {
      return this.docsMode === 'public'
    },

    get docsMachineLinkHref() {
      return '/openapi.json'
    },

    get docsMachineLinkCode() {
      return '/openapi.json'
    },

    get docsAdminModeButtonClass() {
      return {
        'btn-primary': this.docsMode === 'admin',
        'btn-secondary': this.docsMode !== 'admin',
      }
    },

    get showDocsErrorState() {
      return Boolean(this.docsError) && !this.docsLoading
    },

    get showDocsContentState() {
      return !this.docsLoading && !this.docsError && this.docsRenderedMode === this.docsMode
    },

    get docsContentClass() {
      return this.showDocsContentState ? '' : 'is-hidden'
    },

  }
}
