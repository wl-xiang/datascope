import { useEffect, useId, useMemo, useState } from 'react'
import { Input, Popover, PopoverContent, PopoverTrigger, cn } from './ui'
import { registerOpenPopup } from '../lib/escapeManager'
import { Check, Search } from 'lucide-react'

export interface SearchableOption {
  value: string
  label: string
  title?: string
}

/**
 * 带搜索框的下拉选择器（字段较多时比原生 Select 好用）。
 *
 * - 触发器保留与 Select 一致的观感与 testid，便于自动化测试定位；
 * - 候选项使用 role=option + aria-label=标签，行为与 Radix Select 一致；
 * - 打开时注册到 Escape 分层管理器，Esc 只关闭本层而不是连带关闭外层弹窗。
 */
export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = '请选择',
  searchPlaceholder = '输入关键字搜索',
  emptyText = '没有匹配项',
  className,
  triggerTestId,
  searchTestId,
  align = 'start',
}: {
  value: string
  onChange: (v: string) => void
  options: SearchableOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  className?: string
  triggerTestId?: string
  searchTestId?: string
  align?: 'start' | 'center' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const reactId = useId()

  // 打开时注册到统一 Escape 管理器：Esc 只关闭本层
  useEffect(() => {
    if (!open) return
    return registerOpenPopup('picker:' + reactId, () => setOpen(false))
  }, [open, reactId])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return options
    return options.filter((o) => o.label.toLowerCase().indexOf(kw) >= 0 || o.value.toLowerCase().indexOf(kw) >= 0)
  }, [options, keyword])

  const current = options.filter((o) => o.value === value)[0]

  function openPicker() {
    setKeyword('')
    const idx = options.findIndex((o) => o.value === value)
    setActiveIndex(idx >= 0 ? idx : 0)
    setOpen(true)
  }

  function choose(v: string) {
    onChange(v)
    setOpen(false)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const opt = filtered[activeIndex]
      if (opt) choose(opt.value)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card/70 px-3 py-1 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
            className,
          )}
          title={current ? (current.title || current.label) : placeholder}
          data-testid={triggerTestId}
          aria-haspopup="listbox"
          aria-expanded={open}
        >
          <span className={cn('truncate', !current && 'text-muted-foreground')}>{current ? current.label : placeholder}</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 opacity-60" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} sideOffset={4} className="w-[300px] overflow-hidden p-0">
        <div className="flex items-center gap-2 border-b px-2.5 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Input
            autoFocus
            value={keyword}
            onChange={(e) => { setKeyword(e.target.value); setActiveIndex(0) }}
            onKeyDown={onKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-7 border-0 bg-transparent px-0 text-sm shadow-none focus:ring-0"
            data-testid={searchTestId}
          />
        </div>
        <div role="listbox" className="max-h-[260px] overflow-y-auto p-1 ds-scroll" data-testid={triggerTestId ? triggerTestId + '-list' : undefined}>
          {filtered.length === 0 && (
            <div className="px-2 py-4 text-center text-xs text-muted-foreground">{emptyText}</div>
          )}
          {filtered.map((o, i) => (
            <div
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              aria-label={o.label}
              title={o.title || o.label}
              data-testid={`picker-option-${o.value}`}
              onClick={() => choose(o.value)}
              onMouseEnter={() => setActiveIndex(i)}
              className={cn(
                'flex cursor-default select-none items-center gap-2 rounded-[var(--r-menu-item)] px-2 py-1.5 text-sm outline-none',
                i === activeIndex && 'bg-accent text-accent-foreground',
              )}
            >
              <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', o.value === value ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                {o.value === value && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              <span className="truncate flex-1">{o.label}</span>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
