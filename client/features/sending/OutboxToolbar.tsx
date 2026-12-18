import { useState } from 'react'
import { Filter, Search } from 'lucide-react'
import type { SentQuery } from '../../api/outbound'

export function OutboxToolbar(
  { query, domains, change }: { query: SentQuery; domains: string[]; change: (query: SentQuery) => void },
) {
  const [advanced, setAdvanced] = useState(false)
  const [dates, setDates] = useState({ start: '', end: '' })
  return (
    <form
      className='sent-tools'
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const next = { ...query }
        for (const key of ['q', 'from', 'to'] as const) next[key] = String(form.get(key) || '').trim()
        for (const key of ['start', 'end'] as const) {
          if (!dates[key]) {
            delete next[key]
            continue
          }
          const date = new Date(dates[key] + 'T00:00:00')
          if (key === 'end') date.setDate(date.getDate() + 1)
          next[key] = date.toISOString()
        }
        change(next)
      }}
      onReset={() => {
        setDates({ start: '', end: '' })
        setAdvanced(false)
        change({})
      }}
    >
      <div className='search-row'>
        <input
          className='input'
          type='search'
          aria-label='搜索已发送'
          name='q'
          placeholder='搜索主题、发件人、收件人…'
        />
        <button className='btn btn-icon' aria-label='搜索'>
          <Search size={15} />
        </button>
        <button
          type='button'
          className='btn btn-icon'
          aria-label='高级筛选'
          aria-expanded={advanced}
          onClick={() => setAdvanced(!advanced)}
        >
          <Filter size={15} />
        </button>
      </div>
      <div className='filter-row'>
        <select
          className='select'
          aria-label='时间排序'
          value={query.sort || 'desc'}
          onChange={(e) => change({ ...query, sort: e.target.value })}
        >
          <option value='desc'>最新优先</option>
          <option value='asc'>最早优先</option>
        </select>
        <select
          className='select'
          aria-label='发件域名'
          value={query.domain || ''}
          onChange={(e) => change({ ...query, domain: e.target.value })}
        >
          <option value=''>全部域名</option>
          {domains.map((d) => <option key={d}>{d}</option>)}
        </select>
        <select
          className='select'
          aria-label='投递状态'
          value={query.status || ''}
          onChange={(e) => change({ ...query, status: e.target.value })}
        >
          <option value=''>全部状态</option>
          <option value='pending'>投递中</option>
          <option value='delivered'>已送达</option>
          <option value='failed'>投递异常</option>
          <option value='unknown'>待确认</option>
        </select>
      </div>
      <div hidden={!advanced}>
        <input className='input' name='from' aria-label='发件人' placeholder='完整发件地址' />
        <input className='input' name='to' aria-label='收件人' placeholder='完整收件地址' />
        <label>
          开始日期<input
            type='date'
            className='input'
            value={dates.start}
            max={dates.end}
            onChange={(e) => setDates({ ...dates, start: e.target.value })}
          />
        </label>
        <label>
          结束日期<input
            type='date'
            className='input'
            value={dates.end}
            min={dates.start}
            onChange={(e) => setDates({ ...dates, end: e.target.value })}
          />
        </label>
        <button className='btn btn-sm'>应用筛选</button>
      </div>
      {(advanced || Object.values(query).some(Boolean)) && (
        <button type='reset' className='btn btn-sm btn-ghost'>清空筛选</button>
      )}
    </form>
  )
}
