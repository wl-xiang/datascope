import { useEffect, useState } from 'react'
import type { Column, Filter } from '../lib/types'
import {
  FilterRow, filterToRow, opsForKind, needsValue, validateFilterRow, rowToFilter,
  DATE_PRESETS, DatePreset, relativeDateRange, isDateColumn,
} from '../lib/format'
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, Alert, cn } from './ui'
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

  return (
    <div className="ds-filter-panel rounded-lg border bg-card/75 p-3 shadow-sm animate-fade-in">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground">筛选条件（多个条件之间为“且”关系）</span>
        <Button variant="ghost" size="sm" onClick={addRow} disabled={filterableCols.length === 0} data-testid="filter-add">
          <Plus className="h-3.5 w-3.5" />添加条件
        </Button>
      </div>
      {rows.length === 0 && (
        <div className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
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
          return (
            <div key={i} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}.</span>
                <Select
                  value={row.column}
                  onValueChange={(v) => {
                    const nc = colByName[v]
                    const nops = nc ? opsForKind(nc.kind) : []
                    updateRow(i, { column: v, op: nops.length ? nops[0].value : 'eq', value: '', value2: '' })
                  }}
                >
                  <SelectTrigger className="w-[180px]" data-testid={`filter-col-${i}`}>
                    <SelectValue placeholder="选择字段" />
                  </SelectTrigger>
                  <SelectContent>
                    {filterableCols.map((c) => (
                      <SelectItem key={c.name} value={c.name}>{c.display_name || c.label || c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={row.op} onValueChange={(v) => updateRow(i, { op: v, value2: '' })}>
                  <SelectTrigger className="w-[132px]" data-testid={`filter-op-${i}`}>
                    <SelectValue placeholder="条件" />
                  </SelectTrigger>
                  <SelectContent>
                    {ops.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {showValue && kind === 'bool' && (
                  <Select value={row.value} onValueChange={(v) => updateRow(i, { value: v })}>
                    <SelectTrigger className="w-[110px]" data-testid={`filter-val-${i}`}>
                      <SelectValue placeholder="选择" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="true">是</SelectItem>
                      <SelectItem value="false">否</SelectItem>
                    </SelectContent>
                  </Select>
                )}

                {showValue && kind === 'number' && (
                  <>
                    <Input
                      className="w-[130px]"
                      data-testid={`filter-val-${i}`}
                      placeholder={isRange ? '起始值' : '数值'}
                      value={row.value}
                      onChange={(e) => updateRow(i, { value: e.target.value })}
                    />
                    {isRange && (
                      <>
                        <span className="text-xs text-muted-foreground">~</span>
                        <Input
                          className="w-[130px]"
                          data-testid={`filter-val2-${i}`}
                          placeholder="结束值"
                          value={row.value2}
                          onChange={(e) => updateRow(i, { value2: e.target.value })}
                        />
                      </>
                    )}
                  </>
                )}

                {showValue && dateKind && (
                  <>
                    <Input
                      type={kind === 'datetime' ? 'datetime-local' : 'date'}
                      className="w-[190px]"
                      data-testid={`filter-val-${i}`}
                      value={kind === 'datetime' ? row.value.replace(' ', 'T').slice(0, 16) : row.value.slice(0, 10)}
                      onChange={(e) => updateRow(i, { value: e.target.value })}
                    />
                    {isRange && (
                      <>
                        <span className="text-xs text-muted-foreground">~</span>
                        <Input
                          type={kind === 'datetime' ? 'datetime-local' : 'date'}
                          className="w-[190px]"
                          data-testid={`filter-val2-${i}`}
                          value={kind === 'datetime' ? row.value2.replace(' ', 'T').slice(0, 16) : row.value2.slice(0, 10)}
                          onChange={(e) => updateRow(i, { value2: e.target.value })}
                        />
                      </>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="sm" className="h-9 px-2">
                          <CalendarDays className="h-3.5 w-3.5" />快捷日期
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
                    className={cn('flex-1 min-w-[160px] max-w-[320px]')}
                    data-testid={`filter-val-${i}`}
                    placeholder="查询值"
                    value={row.value}
                    onChange={(e) => updateRow(i, { value: e.target.value })}
                  />
                )}

                <Button variant="ghost" size="icon" onClick={() => removeRow(i)} aria-label="删除该条件" data-testid={`filter-remove-${i}`}>
                  <Trash2 className="h-4 w-4 text-muted-foreground" />
                </Button>
              </div>
              {errors[i] && <div className="pl-7 text-xs text-destructive" data-testid={`filter-err-${i}`}>{errors[i]}</div>}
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
