import { useState, type FormEvent } from 'react'
import { Check, Pencil, Tag, Trash2, X } from 'lucide-react'
import type { TagRecord } from '../../api/types'
import { EmptyState, Modal } from '../../components/ui'

interface TagsDialogProps {
  tags: TagRecord[]
  busy: boolean
  error: string
  onRename: (tagId: number, name: string) => Promise<boolean>
  onDelete: (tag: TagRecord) => Promise<void>
  onClose: () => void
}

export function TagsDialog({
  tags,
  busy,
  error,
  onRename,
  onDelete,
  onClose,
}: TagsDialogProps) {
  const [editingId, setEditingId] = useState<number | null>(null)
  const [draftName, setDraftName] = useState('')
  const [localError, setLocalError] = useState('')

  const startEdit = (tag: TagRecord) => {
    setEditingId(tag.id)
    setDraftName(tag.name)
    setLocalError('')
  }

  const handleRenameSubmit = async (event: FormEvent, tagId: number) => {
    event.preventDefault()
    const trimmed = draftName.trim()
    if (!trimmed) {
      setLocalError('请输入标签名称')
      return
    }
    setLocalError('')
    const ok = await onRename(tagId, trimmed)
    if (ok) setEditingId(null)
  }

  return (
    <Modal
      open
      title="收件地址标签"
      size="md"
      busy={busy}
      onClose={onClose}
      footer={
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          完成
        </button>
      }
    >
      {(localError || error) && (
        <div className="auth-error" role="alert" style={{ marginBottom: 0 }}>
          {localError || error}
        </div>
      )}

      {tags.length === 0 ? (
        <EmptyState
          compact
          icon={<Tag size={18} />}
          title="暂无标签"
          description="可在邮件阅读器中为收件地址添加标签。"
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tags.map((tag) => (
            <div
              key={tag.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {editingId === tag.id ? (
                <form
                  style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}
                  onSubmit={(e) => void handleRenameSubmit(e, tag.id)}
                >
                  <input
                    className="input"
                    style={{ height: 28 }}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    aria-label="新标签名称"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    aria-label="保存标签名称"
                  >
                    <Check size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEditingId(null)}
                    aria-label="取消重命名"
                  >
                    <X size={13} />
                  </button>
                </form>
              ) : (
                <>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, fontSize: 13 }}>{tag.name}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {tag.recipient_count} 个收件人
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      onClick={() => startEdit(tag)}
                      disabled={busy}
                      title="重命名"
                      aria-label={`重命名 ${tag.name}`}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-icon"
                      onClick={() => void onDelete(tag)}
                      disabled={busy}
                      title="删除标签"
                      aria-label={`删除 ${tag.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
