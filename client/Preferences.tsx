import { useState } from 'react'

const key = 'kemail.console.reading'
const defaults: ReadingPreferences = {
  density: 'standard',
  previewLines: 1,
  remoteImages: false,
  preferText: false,
}
export type ReadingPreferences = {
  remoteImages: boolean
  preferText: boolean
  density: 'standard' | 'compact'
  previewLines: 0 | 1 | 2
}

function readPreferences(): ReadingPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}')
    return {
      density: value.density === 'compact' ? 'compact' : 'standard',
      previewLines: [0, 1, 2].includes(value.previewLines) ? value.previewLines : 1,
      remoteImages: value.remoteImages === true,
      preferText: value.preferText === true,
    }
  } catch {
    return defaults
  }
}

export function usePreferences() {
  const [value, setValue] = useState(readPreferences)
  const [temporary, setTemporary] = useState(false)
  function save(next: ReadingPreferences) {
    setValue(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setTemporary(false)
    } catch {
      setTemporary(true)
    }
  }
  return { value, save, temporary }
}

const options = [
  [
    'remoteImages',
    '自动加载远程图片',
    '加载 HTTPS 图片时，发件人可能获知你的 IP 地址和打开时间。也可以在阅读器中仅为当前邮件加载。',
  ],
  ['preferText', '优先显示纯文本', '同时包含两种正文时，先显示纯文本。只有 HTML 正文时仍显示 HTML。'],
] as const

export function Preferences({ value, save, temporary }: ReturnType<typeof usePreferences>) {
  return (
    <div className='page-scroll'>
      <div className='page-container preferences'>
        <div className='page-header'>
          <h2>总设置</h2>
          <button
            className='btn btn-ghost'
            disabled={!value.remoteImages && !value.preferText && value.density === defaults.density &&
              value.previewLines === 1}
            onClick={() => save(defaults)}
          >
            恢复默认
          </button>
        </div>
        <h3>邮件阅读</h3>
        <div className='card'>
          {options.map(([name, title, hint]) => (
            <label key={name}>
              <span>
                <strong>{title}</strong>
                <small id={name}>{hint}</small>
              </span>
              <input
                type='checkbox'
                role='switch'
                aria-label={title}
                aria-describedby={name}
                checked={value[name]}
                onChange={(e) => save({ ...value, [name]: e.target.checked })}
              />
            </label>
          ))}
        </div>
        <h3>邮件列表</h3>
        <div className='card'>
          <label>
            列表密度<select
              className='input'
              value={value.density}
              onChange={(e) => save({ ...value, density: e.target.value as ReadingPreferences['density'] })}
            >
              <option value='standard'>标准</option>
              <option value='compact'>紧凑</option>
            </select>
          </label>
          <label>
            正文摘要<select
              className='input'
              value={value.previewLines}
              onChange={(e) =>
                save({ ...value, previewLines: Number(e.target.value) as ReadingPreferences['previewLines'] })}
            >
              <option value='0'>隐藏</option>
              <option value='1'>1 行</option>
              <option value='2'>2 行</option>
            </select>
          </label>
        </div>
        <p role='status'>
          {temporary
            ? '浏览器无法保存设置，本次更改仅在刷新前有效。'
            : '更改自动保存在当前浏览器，同一浏览器的登录会话共用。'}
        </p>
      </div>
    </div>
  )
}
