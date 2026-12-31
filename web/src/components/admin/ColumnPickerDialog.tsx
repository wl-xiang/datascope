import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { Column } from '../../lib/types'
import {
  Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, Input, Spinner, cn,
} from '../ui'
import { Columns3, Search } from 'lucide-react'

/**
 * 字段级授权配置弹窗：为“指定某张数据表的指定字段”规则勾选允许访问的字段。
 */
export default function ColumnPickerDialog({
  open, onOpenChange, dsId, schema, table, value, onConfirm,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  dsId: string
  schema: string
  table: string
  value: string[]
  onConfirm: (cols: string[]) => void
}) {
  const [selected, setSelected] = useState<string[]>(value)
  const [q, setQ] = useState('')

  useEffect(() => {
    if (!open) return
    setSelected(value.slice())
    setQ('')
  }, [open, value])

  const ready = !!schema.trim() && !!table.trim()
  const columnsQuery = useQuery({
    queryKey: ['perm-admin-columns', dsId, schema.trim(), table.trim()],
    queryFn: () => api.columns(dsId, schema.trim(), table.trim()),
    enabled: open && ready,
    staleTime: 60000,
    retry: false,
  })
  const columns: Column[] = columnsQuery.data?.items || []

  const filtered = useMemo(() => {
    const key = q.trim().toLowerCase()
    if (!key) return columns
    return columns.filter((c) => {
      const name = (c.display_name || c.label || c.name || '').toLowerCase()
      return name.indexOf(key) >= 0 || (c.name || '').toLowerCase().indexOf(key) >= 0
    })
  }, [columns, q])

  const selectedSet = useMemo(() => new Set(selected), [selected])

  function toggle(name: string, checked: boolean) {
    setSelected((prev) => {
      const next = prev.filter((c) => c !== name)
      if (checked) next.push(name)
      return next
    })
  }

  function toggleAll(checked: boolean) {
    if (checked) setSelected(filtered.map((c) => c.name))
    else setSelected((prev) => prev.filter((c) => filtered.every((f) => f.name !== c)))
  }

  const allChecked = filtered.length > 0 && filtered.every((c) => selectedSet.has(c.name))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="perm-column-picker">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
              <Columns3 className="h-5 w-5" />
            </div>
            <DialogTitle>配置可见字段</DialogTitle>
          </div>
          <DialogDescription>
            为「{schema.trim() || '（未填写 Schema）'}.{table.trim() || '（未填写表名）'}」勾选允许该用户查看的字段；
            未勾选的字段不会出现在列表、筛选、导出与接口返回中。
          </DialogDescription>
        </DialogHeader>

        {!ready && (
          <div className="rounded-[var(--r-dialog-ctrl)] border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
            请先填写 Schema 与表名，再配置字段
          </div>
        )}

        {ready && (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-7 text-xs"
                placeholder="搜索字段…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                data-testid="perm-column-search"
              />
            </div>

            <div className="max-h-[280px] min-h-[120px] overflow-y-auto rounded-[var(--r-dialog-ctrl)] border p-1 ds-scroll">
              {columnsQuery.isLoading && (
                <div className="flex items-center gap-1.5 px-2 py-3 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />正在加载字段…</div>
              )}
              {columnsQuery.isError && (
                <div className="px-2 py-3 text-xs text-destructive">字段列表加载失败：{(columnsQuery.error as any)?.message || '未知错误'}</div>
              )}
              {!columnsQuery.isLoading && !columnsQuery.isError && columns.length === 0 && (
                <div className="px-2 py-3 text-xs text-muted-foreground">该表没有可用字段</div>
              )}
              {filtered.length === 0 && columns.length > 0 && (
                <div className="px-2 py-3 text-xs text-muted-foreground">没有匹配的字段</div>
              )}
              {filtered.map((c) => (
                <label
                  key={c.name}
                  className="flex cursor-pointer items-center gap-2 rounded-[var(--r-menu-item)] px-2 py-1.5 hover:bg-accent"
                  data-testid={`perm-column-item-${c.name}`}
                >
                  <Checkbox
                    checked={selectedSet.has(c.name)}
                    onCheckedChange={(v) => toggle(c.name, v === true)}
                    aria-label={`选择字段 ${c.display_name || c.label || c.name}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-xs">{c.display_name || c.label || c.name}</span>
                  {c.primary_key && <Badge variant="muted" className="shrink-0 text-[10px]">PK</Badge>}
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{c.name}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{c.data_type}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => toggleAll(!allChecked)} data-testid="perm-column-toggle-all">
                  {allChecked ? '取消全选' : '全选当前'}
                </Button>
                <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected([])} data-testid="perm-column-clear">
                  清空
                </Button>
              </div>
              <span className={cn('text-xs', selected.length === 0 ? 'text-destructive' : 'text-muted-foreground')} data-testid="perm-column-count">
                已选 {selected.length} 个字段
              </span>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button
            disabled={selected.length === 0}
            onClick={() => { onConfirm(selected.slice()); onOpenChange(false) }}
            data-testid="perm-column-confirm"
          >
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
