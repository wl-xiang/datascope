import { useEffect, useState } from 'react'
import type { Column, Filter } from '../lib/types'
import {
  FilterRow, filterToRow, opsForKind, needsValue, validateFilterRow, rowToFilter,
  DATE_PRESETS, DatePreset, relativeDateRange, isDateColumn, opSymbol,
} from '../lib/format'
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, cn } from './ui'
import SearchableSelect from './SearchableSelect'
import { Plus, Trash2, CalendarDays } from 'lucide-react'

export default function FilterBuilder({
  columns, applied, onApply, onClose,
}: {
  columns: Column[]
  applied: Filter[]
  onApply: (filters: Filter[]) => void
  onClose: () => void
}) {
  const filterableCols = columns.filter((c) => !c.masked && c.kind !== 'binary')
  const colByName: Record<string, Column> = {}
  columns.forEach((c) => { colByName[c.name] = c })

  const [rows, setRows] = useState<FilterRow[]>(() => applied.map(filterToRow))
  const [errors, setErrors] = useState<(string | null)[]>([])

  useEffect(() => {
    setRows(applied.map(filterToRow))
    setErrors([])
  }, [applied])

  function addRow() {
    if (filterableCols.length === 0) return
    const col = filterableCols[0]
    const ops = opsForKind(col.kind)
    setRows([...rows, { column: col.name, op: ops.length ? ops[0].value : 'eq', value: '', value2: '' }])
    setErrors([...errors, null])
  }

  function updateRow(i: number, patch: Partial<FilterRow>) {
    const next = rows.slice()
    next[i] = { ...next[i], ...patch }
    setRows(next)
    const e = errors.slice()
    e[i] = null
    setErrors(e)
  }

  function removeRow(i: number) {
    setRows(rows.filter((_, idx) => idx !== i))
    setErrors(errors.filter((_, idx) => idx !== i))
  }

  function applyPreset(i: number, preset: DatePreset) {
    const row = rows[i]
    const [start, end] = relativeDateRange(preset)
    if (row.op === 'between') {
      updateRow(i, { value: start, value2: end })
    } else if (row.op === 'before') {
      updateRow(i, { value: start })
    } else if (row.op === 'after') {
      updateRow(i, { value: end })
    } else {
      updateRow(i, { value: start })
    }
  }

  function apply() {
    const nextErrors: (string | null)[] = []
    let hasErr = false
    rows.forEach((r, i) => {
      const msg = validateFilterRow(r, colByName[r.column], i + 1)
      nextErrors.push(msg)
      if (msg) hasErr = true
    })
    setErrors(nextErrors)
    if (hasErr) return
    const out: Filter[] = []
    rows.forEach((r) => {
      const col = colByName[r.column]
      if (col) out.push(rowToFilter(r, col))
    })
    onApply(out)
    onClose()
  }

  function clearAll() {
    setRows([])
    setErrors([])
    onApply([])
    onClose()
  }

  function colFullTitle(c: Column | undefined, fallback: string): string {
    if (!c) return fallback
    const label = c.display_name || c.label || c.name
    return label && label !== c.name ? `${label}（字段名：${c.name}）` : c.name
  }

  return (
    <div className="ds-filter-panel rounded-lg border bg-card/75 p-3 shadow-sm animate-fade-in">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground">筛选条件（多个条件之间为“且”关系）</span>
        <Button variant="ghost" size="sm" onClick={addRow} disabled={filterableCols.length === 0} data-testid="filter-add">
          <Plus className="h-3.5 w-3.5" />添加条件
        </Button>
      </div>
      {rows.length === 0 && (
        <div className="rounded-[var(--r-filter-empty)] border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
          暂无筛选条件，点击“添加条件”开始构建筛选
        </div>
      )}
      <div className="flex flex-col gap-2">
        {rows.map((row, i) => {
          const col = colByName[row.column]
          const ops = col ? opsForKind(col.kind) : []
          const isRange = row.op === 'between'
          const showValue = needsValue(row.op)
          const kind = col ? col.kind : 'string'
          const dateKind = col ? isDateColumn(col) : false
          const opObj = ops.filter((o) => o.value === row.op)[0]
          const opLabel = opObj ? opObj.label : row.op
          const boolLabel = row.value === 'true' ? '是' : row.value === 'false' ? '否' : '选择'
          const dateInputType = kind === 'datetime' ? 'datetime-local' : 'date'
          const v1Display = kind === 'datetime' ? row.value.replace(' ', 'T').slice(0, 16) : row.value.slice(0, 10)
          const v2Display = kind === 'datetime' ? row.value2.replace(' ', 'T').slice(0, 16) : row.value2.slice(0, 10)

          return (
            <div key={i} className="flex flex-col gap-1" data-testid={`filter-row-${i}`}>
              <div className="overflow-x-auto pb-0.5 ds-scroll">
                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                  <span className="w-6 shrink-0 text-center text-xs font-medium text-muted-foreground" title={`条件 ${i + 1}`} data-testid={`filter-index-${i}`}>
                    {i + 1}.
                  </span>
                  <SearchableSelect
                    value={row.column}
                    onChange={(v) => {
                      const nc = colByName[v]
                      const nops = nc ? opsForKind(nc.kind) : []
                      updateRow(i, { column: v, op: nops.length ? nops[0].value : 'eq', value: '', value2: '' })
                    }}
                    options={filterableCols.map((c) => ({
                      value: c.name,
                      label: c.display_name || c.label || c.name,
                      title: colFullTitle(c, c.name),
                    }))}
                    placeholder="选择字段"
                    searchPlaceholder="搜索字段（按名称关键字）"
                    emptyText="没有匹配的字段"
                    className="w-[164px] shrink-0"
                    triggerTestId={`filter-col-${i}`}
                    searchTestId={`filter-col-search-${i}`}
                  />

                  <Select value={row.op} onValueChange={(v) => updateRow(i, { op: v, value2: '' })}>
                    <SelectTrigger className="w-[136px] shrink-0" title={opSymbol(row.op) ? `${opLabel}（${opSymbol(row.op)}）` : opLabel} data-testid={`filter-op-${i}`}>
                      <SelectValue placeholder="条件" />
                    </SelectTrigger>
                    <SelectContent>
                      {ops.map((o) => (
                        <SelectItem key={o.value} value={o.value} title={o.symbol ? `${o.label}（${o.symbol}）` : o.label}>
                          {/* 符号用 aria-hidden 包裹：既直观展示 >= / <=，又不改变选项的可访问名称 */}
                          <span className="inline-flex items-center gap-2">
                            <span>{o.label}</span>
                            {o.symbol && <span aria-hidden="true" className="font-mono text-[11px] text-muted-foreground">{o.symbol}</span>}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {showValue && kind === 'bool' && (
                    <Select value={row.value} onValueChange={(v) => updateRow(i, { value: v })}>
                      <SelectTrigger className="w-[108px] shrink-0" title={boolLabel} data-testid={`filter-val-${i}`}>
                        <SelectValue placeholder="选择" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="true">是</SelectItem>
                        <SelectItem value="false">否</SelectItem>
                      </SelectContent>
                    </Select>
                  )}

                  {showValue && kind === 'number' && !isRange && (
                    <Input
                      className="min-w-[110px] flex-1"
                      data-testid={`filter-val-${i}`}
                      placeholder="数值"
                      title={row.value}
                      value={row.value}
                      onChange={(e) => updateRow(i, { value: e.target.value })}
                    />
                  )}

                  {showValue && kind === 'number' && isRange && (
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <Input
                        className="min-w-[92px] flex-1"
                        data-testid={`filter-val-${i}`}
                        placeholder="起始值"
                        title={row.value}
                        value={row.value}
                        onChange={(e) => updateRow(i, { value: e.target.value })}
                      />
                      <span className="shrink-0 text-xs text-muted-foreground">~</span>
                      <Input
                        className="min-w-[92px] flex-1"
                        data-testid={`filter-val2-${i}`}
                        placeholder="结束值"
                        title={row.value2}
                        value={row.value2}
                        onChange={(e) => updateRow(i, { value2: e.target.value })}
                      />
                    </div>
                  )}

                  {showValue && dateKind && (
                    <>
                      {isRange ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <Input
                            type={dateInputType}
                            className="min-w-[168px] flex-1"
                            data-testid={`filter-val-${i}`}
                            title={row.value}
                            value={v1Display}
                            onChange={(e) => updateRow(i, { value: e.target.value })}
                          />
                          <span className="shrink-0 text-xs text-muted-foreground">~</span>
                          <Input
                            type={dateInputType}
                            className="min-w-[168px] flex-1"
                            data-testid={`filter-val2-${i}`}
                            title={row.value2}
                            value={v2Display}
                            onChange={(e) => updateRow(i, { value2: e.target.value })}
                          />
                        </div>
                      ) : (
                        <Input
                          type={dateInputType}
                          className="min-w-[164px] flex-1"
                          data-testid={`filter-val-${i}`}
                          title={row.value}
                          value={v1Display}
                          onChange={(e) => updateRow(i, { value: e.target.value })}
                        />
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" size="sm" className="h-9 shrink-0 px-2" title="快捷日期范围" aria-label="快捷日期范围">
                            <CalendarDays className="h-3.5 w-3.5" /><span className="hidden xl:inline">快捷日期</span>
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          {DATE_PRESETS.map((p) => (
                            <DropdownMenuItem key={p} onSelect={() => applyPreset(i, p)}>{p}</DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}

                  {showValue && !dateKind && kind !== 'number' && kind !== 'bool' && (
                    <Input
                      className={cn('min-w-[120px] flex-1')}
                      data-testid={`filter-val-${i}`}
                      placeholder="查询值"
                      title={row.value === undefined || row.value === null ? '' : String(row.value)}
                      value={row.value}
                      onChange={(e) => updateRow(i, { value: e.target.value })}
                    />
                  )}

                  {!showValue && <div className="min-w-[24px] flex-1" />}

                  <Button variant="ghost" size="icon" className="shrink-0" onClick={() => removeRow(i)} aria-label="删除该条件" title="删除该条件" data-testid={`filter-remove-${i}`}>
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              </div>
              {errors[i] && <div className="pl-8 text-xs text-destructive" data-testid={`filter-err-${i}`}>{errors[i]}</div>}
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 border-t pt-3">
        <Button variant="ghost" size="sm" onClick={clearAll} data-testid="filter-clear">清空条件</Button>
        <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
        <Button size="sm" onClick={apply} data-testid="filter-apply">应用筛选</Button>
      </div>
    </div>
  )
}
