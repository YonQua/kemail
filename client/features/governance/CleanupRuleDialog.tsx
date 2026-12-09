import { useMemo, useRef, useState, type FormEvent } from 'react'
import { createCleanupRule, previewCleanupRule, updateCleanupRule } from '../../api/governance'
import { ConfirmDialog, Modal, useConfirmDialog } from '../../components/ui'

export interface RuleDraft {
  id: number
  name: string
  enabled: boolean
  recipient: string
  sender_contains: string
  subject_contains: string
  note: string
}

export const EMPTY_RULE_DRAFT: RuleDraft = {
  id: 0,
  name: '',
  enabled: true,
  recipient: '',
  sender_contains: '',
  subject_contains: '',
  note: '',
}

interface CleanupRuleDialogProps {
  token: string
  initialDraft: RuleDraft
  onSaved: (isEdit: boolean) => Promise<void>
  onClose: () => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function CleanupRuleDialog({
  token,
  initialDraft,
  onSaved,
  onClose,
  onNotify,
}: CleanupRuleDialogProps) {
  const [draft, setDraft] = useState<RuleDraft>(initialDraft)
  const [submitting, setSubmitting] = useState(false)
  const [previewState, setPreviewState] = useState<{ key: string; count: number } | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const previewReqIdRef = useRef(0)
  const { confirm, dialogProps } = useConfirmDialog()

  const currentMatcherKey = JSON.stringify([
    draft.recipient.trim(),
    draft.sender_contains.trim(),
    draft.subject_contains.trim(),
  ])
  const visiblePreviewCount =
    previewState && previewState.key === currentMatcherKey ? previewState.count : null

  const isDirty = useMemo(
    () =>
      draft.name !== initialDraft.name ||
      draft.enabled !== initialDraft.enabled ||
      draft.recipient !== initialDraft.recipient ||
      draft.sender_contains !== initialDraft.sender_contains ||
      draft.subject_contains !== initialDraft.subject_contains ||
      draft.note !== initialDraft.note,
    [draft, initialDraft]
  )

  const handleRequestClose = () => {
    if (submitting) return
    if (!isDirty) {
      onClose()
      return
    }
    confirm({
      title: '放弃未保存的修改？',
      description: '当前清理规则有未保存的改动，确定关闭并放弃吗？',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      tone: 'danger',
      onConfirm: () => {
        onClose()
      },
    })
  }

  const handlePreview = async () => {
    const reqId = ++previewReqIdRef.current
    const matcher = {
      recipient: draft.recipient.trim(),
      sender_contains: draft.sender_contains.trim(),
      subject_contains: draft.subject_contains.trim(),
    }
    const matcherKey = JSON.stringify([
      matcher.recipient,
      matcher.sender_contains,
      matcher.subject_contains,
    ])
    setPreviewing(true)
    try {
      const data = await previewCleanupRule(token, matcher)
      if (reqId !== previewReqIdRef.current) return
      setPreviewState({ key: matcherKey, count: Number(data.preview?.match_count || 0) })
    } catch (err) {
      if (reqId !== previewReqIdRef.current) return
      setPreviewState(null)
      onNotify(`预览失败: ${(err as Error).message}`, 'error')
    } finally {
      if (reqId === previewReqIdRef.current) setPreviewing(false)
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    try {
      const payload = {
        name: draft.name.trim(),
        enabled: draft.enabled,
        recipient: draft.recipient.trim(),
        sender_contains: draft.sender_contains.trim(),
        subject_contains: draft.subject_contains.trim(),
        note: draft.note.trim(),
      }
      const isEdit = draft.id > 0
      if (isEdit) {
        await updateCleanupRule(token, draft.id, payload)
      } else {
        await createCleanupRule(token, payload)
      }
      await onSaved(isEdit)
    } catch (err) {
      onNotify(`保存规则失败: ${(err as Error).message}`, 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open
        title={draft.id > 0 ? '编辑清理规则' : '新建清理规则'}
        size="md"
        busy={submitting}
        onClose={handleRequestClose}
        onSubmit={handleSubmit}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => void handlePreview()}
              disabled={previewing || submitting}
            >
              {previewing ? '预览中…' : '预览命中数'}
            </button>
            <button type="button" className="btn" onClick={handleRequestClose} disabled={submitting}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor="rule-name">规则名称 *</label>
          <input
            id="rule-name"
            className="input"
            required
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            placeholder="例如：清理推广通知"
            autoFocus
          />
        </div>
        <div className="form-field">
          <label htmlFor="rule-recipient">收件人精确匹配（可选）</label>
          <input
            id="rule-recipient"
            className="input mono"
            value={draft.recipient}
            onChange={(e) => {
              setPreviewState(null)
              setDraft((p) => ({ ...p, recipient: e.target.value }))
            }}
            placeholder="user@example.com"
          />
        </div>
        <div className="form-field">
          <label htmlFor="rule-sender">发件人包含（可选）</label>
          <input
            id="rule-sender"
            className="input"
            value={draft.sender_contains}
            onChange={(e) => {
              setPreviewState(null)
              setDraft((p) => ({ ...p, sender_contains: e.target.value }))
            }}
            placeholder="noreply@promo.example"
          />
        </div>
        <div className="form-field">
          <label htmlFor="rule-subject">主题包含（可选）</label>
          <input
            id="rule-subject"
            className="input"
            value={draft.subject_contains}
            onChange={(e) => {
              setPreviewState(null)
              setDraft((p) => ({ ...p, subject_contains: e.target.value }))
            }}
            placeholder="周报 / 优惠"
          />
        </div>
        <div className="form-field">
          <label htmlFor="rule-note">备注</label>
          <input
            id="rule-note"
            className="input"
            value={draft.note}
            onChange={(e) => setDraft((p) => ({ ...p, note: e.target.value }))}
          />
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft((p) => ({ ...p, enabled: e.target.checked }))}
          />
          <span>启用该规则</span>
        </label>

        {visiblePreviewCount !== null && (
          <div className="chip chip-green" role="status" style={{ alignSelf: 'flex-start' }}>
            当前预计命中 {visiblePreviewCount} 封邮件
          </div>
        )}
      </div>
      </Modal>
      <ConfirmDialog {...dialogProps} />
    </>
  )
}
