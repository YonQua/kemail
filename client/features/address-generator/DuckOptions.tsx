import type { AccountUsage } from '../../api/duck'
import { useState } from 'react'
import type { DuckAccounts } from '../duck/useDuckAccounts'
import type { DuckIssueSession } from '../duck/useDuckIssue'

interface Props {
  duck: DuckIssueSession
  pool: DuckAccounts
  manage?: () => void
}

export function DuckOptions({ duck, pool: { accounts, accountStatus, error, loading, refreshAccounts }, manage }: Props) {
  const { attempt, busy, issued, issue } = duck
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
  const eligible = !manage || (!loading && !error && (owner ? selected?.can_issue : available.length > 0))

  const unavailable = !accounts.some(a => !a.removed_at) ? '请先添加已注册的 Duck 账号'
    : selected?.removed_at ? '账号已移除' : selected && !selected.enabled ? '该账号已停用'
    : selected && selected.token_status !== 'valid' ? '请检查该账号的令牌'
    : selected && cooling(selected) ? '该账号已被 Duck 限制发号，请稍后再试'
    : !pool.length && accounts.some(cooling) ? '暂无可用账号，部分账号仍在 Duck 限制期内'
    : !pool.length ? '请在账号管理中启用生成新别名，并确认令牌有效'
    : !limit ? '每日上限为 0，请在账号管理中调整' : '今日额度已用完，UTC 00:00 重置'

  return <>
    {manage && <label>Duck 账号
        <select className="select" aria-label="生成别名的账号" value={owner} disabled={busy || uncertain}
          onChange={e => setOwner(e.target.value)}>
          <option value="">自动选择（优先今日占用最少）</option>
          {owner && !selected && <option value={owner}>{owner}</option>}
          {accounts.filter(a => !a.removed_at || a.duck_address === owner).map(a =>
            <option key={a.duck_address} value={a.duck_address} disabled={!a.can_issue}>
              {a.duck_address} · {a.can_issue ? '剩余 ' + a.remaining_today : !a.enabled ? '已停用'
                : a.token_status !== 'valid' ? '请检查令牌' : cooling(a) ? 'Duck 限制中' : !a.daily_limit ? '上限为 0' : '额度已用完'}
            </option>)}
        </select>
    </label>}
    <small role="status">
      {!manage ? '系统自动选择可用账号' : loading ? '正在加载账号…' : error || accountStatus !== 'ready'
        ? <button className="btn btn-sm" onClick={refreshAccounts}>读取账号失败，点击重试</button>
        : eligible ? `${owner ? '指定账号' : available.length + ' 个可用账号'} · 今日剩余 ${remaining} / ${limit} 次（UTC）`
        : <>{unavailable} <button className="btn btn-sm" onClick={manage}>Duck 管理</button></>}
      <br />生成一个别名将占用一次申请额度。
    </small>
    {duck.message && <div role="alert">{duck.message}</div>}
    {uncertain && !busy && <small>请重试原申请，避免重复生成。</small>}
    {duck.unknown ? <div role="alert">Duck 可能已生成别名，请先{manage ? '核对生成日志' : '联系管理员核对记录'}。申请编号 {duck.unknown}
      <button className="btn btn-sm" onClick={duck.acknowledge}>已知晓</button>
    </div> : <button className="btn btn-primary" disabled={busy || (!eligible && !uncertain)} onClick={() => void issue(owner)}>
      {busy ? '申请中…' : uncertain ? '重试原申请' : issued ? '再生成一个' : '生成 Duck 别名'}
    </button>}
  </>
}
