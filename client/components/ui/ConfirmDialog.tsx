import { useCallback, useState } from 'react'
import { AlertTriangle, Info, Loader2 } from 'lucide-react'
import { Modal } from './Modal'

export interface ConfirmOptions {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  onConfirm: () => Promise<void> | void
}

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      title={title}
      size="sm"
      role="alertdialog"
      busy={loading}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={loading}
            autoFocus
          >
            {loading && <Loader2 size={14} className="ui-spin" aria-hidden="true" />}
            <span>{loading ? '处理中…' : confirmLabel}</span>
          </button>
        </>
      }
    >
      <div className="ui-confirm-row">
        <div className={`ui-confirm-icon ${tone}`} aria-hidden="true">
          {tone === 'danger' ? <AlertTriangle size={18} /> : <Info size={18} />}
        </div>
        <p className="ui-confirm-message">{description}</p>
      </div>
    </Modal>
  )
}

export function useConfirmDialog() {
  const [pending, setPending] = useState<ConfirmOptions | null>(null)
  const [loading, setLoading] = useState(false)

  const confirm = useCallback((options: ConfirmOptions) => {
    setPending(options)
  }, [])

  const handleCancel = useCallback(() => {
    if (loading) return
    setPending(null)
  }, [loading])

  const handleConfirm = useCallback(async () => {
    if (!pending || loading) return
    setLoading(true)
    try {
      await pending.onConfirm()
      setPending(null)
    } finally {
      setLoading(false)
    }
  }, [loading, pending])

  const dialogProps: ConfirmDialogProps = {
    open: Boolean(pending),
    title: pending?.title || '',
    description: pending?.description || '',
    confirmLabel: pending?.confirmLabel,
    cancelLabel: pending?.cancelLabel,
    tone: pending?.tone || 'primary',
    loading,
    onConfirm: () => {
      void handleConfirm()
    },
    onCancel: handleCancel,
  }

  return { confirm, dialogProps }
}
