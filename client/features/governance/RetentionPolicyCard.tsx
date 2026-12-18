import type { FormEvent } from 'react'
import { Play } from 'lucide-react'
import { formatDateFull } from '../../api/client'
import type { GovernanceStatus } from '../../api/types'

interface RetentionPolicyCardProps {
  draftEnabled: boolean
  savedEnabled: boolean
  daysInput: string
  isDaysValid: boolean
  savingSettings: boolean
  runningRetention: boolean
  runningAllRules: boolean
  status: GovernanceStatus | null
  nextHourlyRun: string
  onDraftEnabledChange: (enabled: boolean) => void
  onDaysInputChange: (value: string) => void
  onSubmit: (event: FormEvent) => void
  onRunRetention: () => void
}

export function RetentionPolicyCard({
  draftEnabled,
  savedEnabled,
  daysInput,
  isDaysValid,
  savingSettings,
  runningRetention,
  runningAllRules,
  status,
  nextHourlyRun,
  onDraftEnabledChange,
  onDaysInputChange,
  onSubmit,
  onRunRetention,
}: RetentionPolicyCardProps) {
  return (
    <form className="card" onSubmit={onSubmit}>
      <div className="gov-card-head">
        <h3 className="card-title" style={{ margin: 0 }}>自动保留策略</h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onRunRetention}
          disabled={savingSettings || runningRetention || runningAllRules}
        >
          <Play size={13} />
          <span>{runningRetention ? '清理中…' : '立即清理过期邮件'}</span>
        </button>
      </div>

      <div className="gov-retention-row">
        <label className="gov-checkbox-label">
          <input
            type="checkbox"
            disabled={savingSettings}
            checked={draftEnabled}
            onChange={(e) => onDraftEnabledChange(e.target.checked)}
          />
          <span>启用自动过期清理</span>
        </label>

        <label className="gov-days-label">
          <span>保留天数</span>
          <div className="gov-days-input-group">
            <input
              type="number"
              disabled={savingSettings}
              min={1}
              max={365}
              step={1}
              inputMode="numeric"
              className="input tabular"
              style={{ width: 84 }}
              value={daysInput}
              onChange={(e) => onDaysInputChange(e.target.value)}
            />
            <span className="gov-days-unit">天（1 ~ 365）</span>
          </div>
        </label>

        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={savingSettings || runningRetention || !isDaysValid}
        >
          {savingSettings ? '保存中…' : '保存策略'}
        </button>
      </div>

      {!isDaysValid && (
        <p className="gov-inline-error">请输入 1 ~ 365 之间的整数天数。</p>
      )}

      <div className="gov-meta-strip">
        {status?.retention?.last_run_at ? (
          <span>
            最近过期清理：{formatDateFull(status.retention.last_run_at)} · 删除{' '}
            <strong className="tabular">{status.retention.last_deleted_count}</strong> 封
          </span>
        ) : (
          <span>最近过期清理：{status ? '尚无记录' : '统计暂不可用'}</span>
        )}
        <span>
          {savedEnabled
            ? `下次预计整点执行：${nextHourlyRun}`
            : '自动定时过期清理已关闭'}
        </span>
        {status?.retention?.last_error && (
          <span className="gov-inline-error">异常：{status.retention.last_error}</span>
        )}
      </div>
    </form>
  )
}
