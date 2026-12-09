import { useState, type FormEvent } from 'react'
import { Modal } from '../../components/ui'

interface SearchDialogProps {
  initialFrom: string
  initialTo: string
  initialSubject: string
  onApply: (filters: { from: string; to: string; subject: string }) => void
  onClose: () => void
}

export function SearchDialog({
  initialFrom,
  initialTo,
  initialSubject,
  onApply,
  onClose,
}: SearchDialogProps) {
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo)
  const [subject, setSubject] = useState(initialSubject)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    onApply({ from: from.trim(), to: to.trim(), subject: subject.trim() })
  }

  return (
    <Modal
      open
      title="高级筛选"
      size="md"
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary">
            应用筛选
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor="filter-from">发件人</label>
          <input
            id="filter-from"
            className="input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="发件人邮箱或关键词"
            autoFocus
          />
        </div>
        <div className="form-field">
          <label htmlFor="filter-to">收件人</label>
          <input
            id="filter-to"
            className="input"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="收件人邮箱或 Duck 别名"
          />
        </div>
        <div className="form-field">
          <label htmlFor="filter-subject">主题</label>
          <input
            id="filter-subject"
            className="input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="主题关键词"
          />
        </div>
      </div>
    </Modal>
  )
}
