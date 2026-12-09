import { Search, X } from 'lucide-react'

export interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: SearchInputProps) {
  return (
    <div className={className ? `ui-search-box ${className}` : 'ui-search-box'}>
      <Search size={14} className="ui-search-icon" aria-hidden="true" />
      <input
        type="text"
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder || '搜索'}
      />
      {value && (
        <button
          type="button"
          className="btn btn-ghost btn-icon ui-search-clear"
          aria-label="清空搜索"
          onClick={() => onChange('')}
        >
          <X size={13} />
        </button>
      )}
    </div>
  )
}
