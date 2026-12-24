import { useEffect, useState } from 'react'
import { listRuns, listDeletions, type AuditView, type CleanupRun, type DeletionEvent, type Filters } from '../../api/governance'
import { formatDateFull } from '../../api/client'
import { sources } from './DeletionSummary'

const roles: Record<string,string> = { system:'定时任务', admin:'管理员', consume:'操作员' }
const states: Record<string,string> = { success:'成功', running:'执行中', failed:'失败', partial:'部分成功', skipped:'跳过', interrupted:'中断' }

export function AuditList({ view, token, refresh, navigate }: {
  view: Exclude<AuditView, { type: 'overview' }>, token: string, refresh: boolean, navigate: (view: AuditView) => void
}) {
  const { filters, type } = view
  const [edit, setEdit] = useState<{ view: AuditView, values: Filters }>()
  const draft = edit?.view === view ? edit.values : filters
  function field(name: string) {
    return { name, value: draft[name] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setEdit({ view, values: { ...draft, [name]: e.target.value } }) }
  }
  const runs = type === 'runs'
  const [page, setPage] = useState<{items: (CleanupRun | DeletionEvent)[], cursor: string | null} | null>()
  useEffect(() => {
    const controller = new AbortController()
    setPage(undefined)
    if (!refresh) (runs ? listRuns : listDeletions)(token, filters, controller.signal).then(data => {
      if (!controller.signal.aborted) setPage(data)
    }).catch(() => { if (!controller.signal.aborted) setPage(null) })
    return () => controller.abort()
  }, [filters, runs, token, refresh])

  function show(filters: Filters = {}) {
    navigate({ type, filters })
  }

  function select(name:string, label:string, values:Record<string,string>) {
    return <select {...field(name)} aria-label={label}>
      <option value="">{label}</option>
      {Object.entries(values).map(([value,text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  }
  return <section className="audit card">
      {runs && <small>定时规则仅记录命中及异常，零命中结果见规则列表。手动执行与过期清理均保留记录。</small>}
      <form key={type} onSubmit={e => {
        e.preventDefault()
        const query: Filters = { ...draft, cursor: '' }
        if (draft.from !== filters.from || draft.to !== filters.to) delete query.max_id
        show(query)
      }}>
        {filters.max_id && <small>统计快照 · 重置后查看最新记录</small>}
        {filters.run_id && <label>本次执行<input type="hidden" name="run_id" value={filters.run_id}/></label>}
        {filters.group_id && <label>同组任务<input type="hidden" name="group_id" value={filters.group_id}/></label>}
        <label>起始日 <input type="date" {...field('from')}/></label>
        <label>截至（不含） <input type="date" {...field('to')}/></label>
        {select('source','全部来源',runs ? { rule:sources.rule, retention:sources.retention } : sources)}
        {select('actor_role','全部角色',roles)}
        {runs ? select('status','全部状态',states) :
          <input {...field('q')} aria-label="邮件 ID 或收发地址" placeholder="纯数字查邮件 ID，其他查地址" maxLength={320}/>}
        <input {...field('rule_id')} aria-label="规则 ID" type="number" min="1" placeholder="规则 ID"/>
        <button className="btn btn-primary">查询</button>
        <button type="button" className="btn btn-ghost" onClick={() => show()}>重置</button>
      </form>
      {page === null ? <p role="alert">查询失败，请重试</p> : !page ? <p>查询中…</p> : !page.items.length ?
        <p>最近 30 天内没有符合条件的记录</p> : page.items.map(row =>
          <div className="audit-row" key={row.id}>
            <span>{formatDateFull('started_at' in row ? row.started_at : row.deleted_at)}<br/>{roles[row.actor_role]} · {sources[row.source]}</span>
            {'group_id' in row ? <>
              <span>{row.rule_name || sources[row.source]} {row.rule_id && '#' + row.rule_id}<br/>
                {states[row.status]} · 命中 {row.match_count ?? '—'} · 删除 {row.deleted_count} {row.error}</span>
              <span><button className="btn btn-ghost" onClick={() => navigate({ type: 'runs', filters: { group_id: row.group_id } })}>同组任务</button>
                <button className="btn btn-ghost" onClick={() => navigate({ type: 'deletions', filters: { run_id: row.id } })}>查看明细</button></span>
            </> : <>
              <span>{row.sender || '未知'} → {row.recipient}<br/>收件于 {formatDateFull(row.received_at || '')}</span>
              <span>邮件 #{row.message_id} {row.rule_id && ' · ' + (row.rule_name || '规则') + ' #' + row.rule_id}</span>
            </>}
          </div>)}
      {filters.cursor && <button className="btn btn-ghost" onClick={() => show({...filters,cursor:''})}>首页</button>}
      {page?.cursor && <button className="btn btn-ghost" onClick={() => show({...filters,cursor:page.cursor!})}>下一页</button>}
  </section>
}
