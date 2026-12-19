import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { AccountUsage } from '../../api/duck'
import type { DuckIssueSession } from './useDuckIssue'
import { IssueResult } from '../../components/IssueResult'

interface Props {
  issuance: DuckIssueSession
  accounts?: AccountUsage[]
  accountStatus?: 'loading' | 'unavailable' | 'ready'
  manage?: () => void
  onOpenInboxForAddress: (address: string) => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function DuckQuickIssue({ issuance, accounts = [], accountStatus, manage, onOpenInboxForAddress, onNotify }: Props) {
  const { attempt, busy, issued, issue } = issuance
  const [selection, setOwner] = useState(attempt?.owner ?? '')
  const owner = attempt?.owner ?? selection
  const uncertain = Boolean(attempt)
  const cooling = (account: AccountUsage) => Date.parse(account.rate_limited_until ?? '') > Date.now()
  const pool = accounts.filter(a => !a.removed_at && a.enabled && a.token_status === 'valid' && !cooling(a))
  const available = accounts.filter(a => a.can_issue)
  const selected = accounts.find(a => a.duck_address === owner)
  const scope = selected ? [selected] : pool
  const remaining = scope.reduce((n, a) => n + a.remaining_today, 0)
  const limit = scope.reduce((n, a) => n + a.daily_limit, 0)
  const eligible = !manage || (owner ? selected?.can_issue : available.length > 0)

  const unavailable = !accounts.some(a => !a.removed_at) ? '请先添加已注册的 Duck 账号'
    : selected?.removed_at ? '账号已移除' : selected && !selected.enabled ? '该账号已停用'
    : selected && selected.token_status !== 'valid' ? '请检查该账号的令牌'
    : selected && cooling(selected) ? '该账号已被 Duck 限制发号，请稍后再试'
    : !pool.length && accounts.some(cooling) ? '暂无可用账号，部分账号仍在 Duck 限制期内'
    : !pool.length ? '请在账号管理中启用生成新别名，并确认令牌有效'
    : !limit ? '每日上限为 0，请在账号管理中调整' : '今日额度已用完，UTC 00:00 重置'

  return <section className="card">
    <div className="domains-quick-head">
      <div>
        <h3 className="card-title">生成 Duck 别名</h3>
        <div className="duck-muted tabular" role="status">
          {!manage ? '系统自动选择可用账号，生成后可复制地址或查看来信。' : accountStatus === 'loading' ? '正在加载账号…' : accountStatus === 'unavailable' ? '暂时无法读取账号列表' : eligible
            ? `${owner ? '指定账号' : available.length + ' 个可用账号'} · Kemail 今日剩余 ${remaining} / ${limit} 次（UTC）`
            : <>{unavailable}
              <button className="btn btn-sm btn-ghost" onClick={manage}>管理账号</button></>}
        </div>
      </div>
      <div className="duck-actions">
        {manage && <select className="select" aria-label="生成别名的账号" value={owner} disabled={busy || !!uncertain}
          onChange={e => setOwner(e.target.value)}>
          <option value="">自动选择（优先今日占用最少）</option>
          {owner && !selected && <option value={owner}>{owner}</option>}
          {accounts.filter(a => !a.removed_at || a.duck_address === owner).map(a =>
            <option key={a.duck_address} value={a.duck_address} disabled={!a.can_issue}>
              {a.duck_address} · {a.can_issue ? '剩余 ' + a.remaining_today : !a.enabled ? '已停用'
                : a.token_status !== 'valid' ? '请检查令牌' : cooling(a) ? 'Duck 限制中' : !a.daily_limit ? '上限为 0' : '额度已用完'}
            </option>)}
        </select>}
        <button className="btn btn-primary" disabled={busy || (!eligible && !uncertain)} onClick={() => void issue(owner)}>
          <Sparkles size={15} />{busy ? '申请中…' : uncertain ? '重试原申请' : '生成别名'}
        </button>
      </div>
    </div>
    {uncertain && !busy && <p role="alert">暂时没收到生成结果。请重试原申请，避免重复生成。</p>}
    {issued && <IssueResult address={issued.mailbox.address} owner={issued.duck_address}
      onOpenInboxForAddress={onOpenInboxForAddress} onNotify={onNotify} />}
  </section>
}
