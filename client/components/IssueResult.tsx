import { ArrowRight } from 'lucide-react'
import { CopyButton } from './ui'

interface IssueResultProps {
  address: string
  owner?: string
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function IssueResult({ address, owner, onOpenInboxForAddress, onNotify }: IssueResultProps) {
  return (
    <div className="domains-generated-box">
      <div className="domains-generated-info">
        <span className="mono domains-generated-addr">{address}</span>
        {owner && <span className="mono">来自 {owner}</span>}
      </div>
      <div className="domains-generated-actions">
        <CopyButton
          value={address}
          label="复制地址"
          onCopied={() => onNotify('邮箱地址已复制', 'success')}
          onError={() => onNotify('复制失败', 'error')}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => onOpenInboxForAddress(address)}
        >
          <span>在收件箱查看</span>
          <ArrowRight size={13} />
        </button>
      </div>
    </div>
  )
}
