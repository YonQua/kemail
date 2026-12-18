import type { Account, Settings } from '../../api/resend'

function verificationLabel(status: string) {
  switch (status) {
    case 'verified':
      return '已验证'
    case 'pending':
      return '验证中'
    case 'sending_disabled':
      return '发信已关闭'
    case 'not_started':
      return '已注册，待配置 DNS'
    case 'failed':
      return '验证失败'
    default:
      return '待验证'
  }
}

interface Props {
  settings: Settings
  choice: string
  setChoice: (id: string) => void
  target: string
  loading: boolean
  pending: boolean
  attempts: number
  issue: { domain: string; text: string }
  act: (account: Account, domain: string, paused?: boolean) => Promise<void>
}

export function DomainList({ settings, choice, setChoice, target, loading, pending, attempts, issue, act }: Props) {
  const accounts = settings.accounts
  const active = accounts.filter(a => a.enabled)
  const selected = active.find((a) => a.id === choice) ?? (active.length === 1 ? active[0] : undefined)
  const registered = new Set(accounts.flatMap((a) => [...Object.keys(a.inventory), ...a.owned]))
  const remaining = settings?.domains.filter((d) => !registered.has(d)) ?? []
  const rejected = remaining.filter((d) => settings?.unsupported?.includes(d))
  const available = remaining.filter((d) => !rejected.includes(d))
  const groups = [
    { title: '已接入', domains: [...registered] },
    { title: '待接入', domains: available },
  ]

  return (
    <section className="card">
      <header className="sending-toolbar">
        <strong>发信域名</strong>
        {available.length > 0 && active.length > 1 && (
          <select
            aria-label="配置到账号"
            className="select"
            value={selected?.id ?? ''}
            disabled={!!target}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">选择接入账号</option>
            {active.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · ••••{a.key_suffix}
              </option>
            ))}
          </select>
        )}
      </header>
      {available.length > 0 && (
        <p className="sending-note">
          {!active.length
            ? '请先启用账号'
            : selected
              ? '配置时将自动登记域名并补齐发信 DNS'
              : '选择账号后可配置待接入域名'}
        </p>
      )}
      {pending && (
        <p className="sending-note">
          {attempts >= 12
            ? '自动跟踪已结束，可手动刷新或等待每小时同步。'
            : '验证中，页面每 10 秒检查一次，最多 12 次。'}
        </p>
      )}
      {groups.map(
        (group) =>
          group.domains.length > 0 && (
            <div className="sending-options" key={group.title}>
              <h4>
                {group.title} · {group.domains.length}
              </h4>
              {group.domains.map((domain) => {
                const owner = accounts.find((a) => a.owned.includes(domain))
                const teams = accounts.filter((a) => a.inventory[domain])
                const account = owner ?? (teams.length === 1 ? teams[0] : undefined)
                const status = account?.inventory[domain]?.status
                const paused = owner?.paused.includes(domain)
                const outside = !settings.domains.includes(domain)
                const destination = account ?? selected
                const configure =
                  !outside &&
                  teams.length < 2 &&
                  destination?.enabled &&
                  !paused &&
                  (!status || ['not_started', 'failed'].includes(status)) &&
                  (!owner || !!status)
                let label = status ? verificationLabel(status) : '未接入'
                if (teams.length > 1 && !owner) label = '归属冲突，暂停自动绑定'
                else if (paused) label = '已暂停'
                else if (account && !account.enabled) label = '账号已停用'
                else if (owner?.domains.includes(domain)) label = '可发信'
                else if (status === 'verified') label = '已验证 · 待同步归属'
                if (outside) label = '池外 · ' + label
                return (
                  <div key={domain} className="sending-domain">
                    <strong>{domain}</strong>
                    <span className="sending-note">{account?.name}</span>
                    <span className={owner?.domains.includes(domain) ? 'sending-live' : 'sending-note'}>
                      {label}
                    </span>
                    {owner && !outside && (
                      <button
                        className="btn btn-sm"
                        disabled={!!target || loading}
                        onClick={() => void act(owner, domain, !paused)}
                      >
                        {paused ? '恢复发信' : '暂停发信'}
                      </button>
                    )}
                    {configure && destination && (
                      <button
                        className="btn btn-sm"
                        disabled={!!target || loading}
                        onClick={() => void act(destination, domain)}
                      >
                        {target === domain ? '配置中…' : '配置并验证 · ' + destination.name}
                      </button>
                    )}
                    {teams.length > 1 && (
                      <div className="domain-issue">
                        重复登记于 {teams.map((a) => a.name).join('、')}
                        {owner ? '，保留 ' + owner.name : ''}
                      </div>
                    )}
                    {issue.domain === domain && (
                      <div className="domain-issue" role="alert">
                        {issue.text}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ),
      )}
      {rejected.length > 0 && (
        <div className="sending-options">
          <h4>Resend 不支持的公共域名 · {rejected.length}</h4>
          <ul className="sending-rejected">
            {rejected.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
