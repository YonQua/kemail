import { ArrowRight, Sparkles } from 'lucide-react'
import type { GeneratedMailbox } from '../../api/types'
import { CopyButton } from '../../components/ui'

interface QuickIssueCardProps {
  enabledCount: number
  generating: boolean
  generated: GeneratedMailbox | null
  onGenerate: () => void
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function QuickIssueCard({
  enabledCount,
  generating,
  generated,
  onGenerate,
  onOpenInboxForAddress,
  onNotify,
}: QuickIssueCardProps) {
  return (
    <div className="card">
      <div className="domains-quick-head">
        <div>
          <h3 className="card-title" style={{ marginBottom: 4 }}>快速发号</h3>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
            从当前已启用发放且 Cloudflare Zone 为 active 的域名池中随机生成测试邮箱。
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onGenerate}
          disabled={generating || enabledCount === 0}
          title={enabledCount === 0 ? '请先启用至少一个域名' : undefined}
        >
          <Sparkles size={14} />
          <span>{generating ? '生成中…' : '生成测试邮箱'}</span>
        </button>
      </div>

      {generated && (
        <div className="domains-generated-box">
          <div className="domains-generated-info">
            <span className="mono domains-generated-addr">{generated.address}</span>
            <span className="domains-generated-meta">
              所属域名：<span className="mono">{generated.domain}</span>
            </span>
          </div>
          <div className="domains-generated-actions">
            <CopyButton
              value={generated.address}
              label="复制地址"
              onCopied={() => onNotify('邮箱地址已复制', 'success')}
              onError={() => onNotify('复制失败', 'error')}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenInboxForAddress(generated.address)}
            >
              <span>在收件箱查看</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
