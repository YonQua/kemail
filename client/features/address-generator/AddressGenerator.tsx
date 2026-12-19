import { CircleCheck, Globe, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { MailPermissions } from '../../api/types'
import { Modal } from '../../components/ui'
import { IssueResult } from '../../components/IssueResult'
import type { DuckAccounts } from '../duck/useDuckAccounts'
import type { DuckIssueSession } from '../duck/useDuckIssue'
import { DomainOptions } from './DomainOptions'
import { DuckOptions } from './DuckOptions'
import './address-generator.css'

const sources = [
  { id: 'domain', title: '域名地址', description: '自有域名直接收信', Icon: Globe },
  { id: 'duck', title: 'Duck 别名', description: '@duck.com 转发收信', Icon: ShieldCheck },
] as const

export type Source = typeof sources[number]['id']

interface Props {
  token: string
  permissions: MailPermissions
  pool: DuckAccounts
  duck: DuckIssueSession
  source: Source | null
  select: (source: Source) => void
  close: () => void
  inbox: (address: string) => void
  manage: (tab: 'domains' | 'duck') => void
  onNotify: (message: string, tone?: 'success' | 'error') => void
}

export function AddressGenerator({ token, permissions, pool, duck, source, select, close, inbox, manage, onNotify }: Props) {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const isDuck = source === 'duck' && permissions.consume
  const result = isDuck ? duck.issued?.mailbox.address : address
  const openManagement = () => {
    close()
    manage(isDuck ? 'duck' : 'domains')
  }

  return <Modal open={!!source} title="生成地址" onClose={close}>
    <div className="address-generator">
      {permissions.consume && <div className="address-sources" role="group" aria-label="地址来源">
        {sources.map(({ id, title, description, Icon }) => (
          <button key={id} type="button" aria-pressed={source === id} aria-label={title}
            aria-describedby={`source-${id}`} onClick={() => select(id)}>
            <Icon size={17} aria-hidden />
            <strong>{title}</strong>
            {source === id && <CircleCheck size={16} aria-hidden />}
            <small id={`source-${id}`}>{description}</small>
          </button>
        ))}
      </div>}
      {isDuck
        ? <DuckOptions duck={duck} pool={pool} manage={permissions.admin ? openManagement : undefined} />
        : <DomainOptions token={token} busy={busy} setBusy={setBusy} issued={!!address} onIssued={setAddress}
            manage={permissions.admin ? openManagement : undefined} />}
      {result && <div aria-live="polite">
        <small>最近生成</small>
        <IssueResult address={result} owner={isDuck ? duck.issued?.duck_address : undefined}
          onOpenInboxForAddress={value => { close(); inbox(value) }} onNotify={onNotify} />
      </div>}
    </div>
  </Modal>
}
