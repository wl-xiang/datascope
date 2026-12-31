import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { Filter, Sort } from '../lib/types'
import { Button, Checkbox, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Alert, Spinner, cn } from './ui'
import { toastSuccess } from './toast'
import { Download, FileSpreadsheet, Filter as FilterIcon } from 'lucide-react'

export default function ExportDialog({
  open, onOpenChange, dsId, schema, table, filters, sorts, canExport, filterChips,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  dsId: string
  schema: string
  table: string
  filters: Filter[]
  sorts: Sort[]
  canExport: boolean
  filterChips?: string[]
}) {
  const [allColumns, setAllColumns] = useState(false)
  const [keepFilters, setKeepFilters] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // 每次打开时默认保留当前筛选条件
  useEffect(() => {
    if (open) setKeepFilters(true)
  }, [open])

  const hasFilters = filters.length > 0
  const keep = keepFilters && hasFilters

  async function doExport() {
    setLoading(true)
    setError('')
    try {
      const { blob, filename } = await api.exportCsv(dsId, schema, table, {
        filters: keep ? filters : [],
        sorts,
        all_columns: allColumns,
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => {
        try { URL.revokeObjectURL(url) } catch { /* ignore */ }
      }, 2000)
      toastSuccess(`已导出 ${filename}${keep ? '（保留筛选条件）' : ''}`)
      onOpenChange(false)
    } catch (err: any) {
      setError(err?.message || '导出失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="export-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <DialogTitle>导出 CSV</DialogTitle>
          </div>
          <DialogDescription>
            将按照当前排序导出数据（UTF-8 编码，兼容 Excel 打开）。
            {keep ? '本次导出保留当前筛选条件。' : hasFilters ? '本次导出未保留筛选条件，将导出全部数据。' : '当前没有筛选条件，将导出全部数据。'}
          </DialogDescription>
        </DialogHeader>
        {!canExport && (
          <Alert variant="warning">当前账号没有该数据源的导出权限，请联系管理员开通。</Alert>
        )}
        {error && <Alert variant="destructive">{error}</Alert>}

        <div
          className={cn(
            'flex cursor-pointer items-start gap-2.5 rounded-[var(--r-dialog-ctrl)] border bg-card/60 p-3 text-sm',
            !hasFilters && 'cursor-not-allowed opacity-60',
          )}
          onClick={() => { if (hasFilters) setKeepFilters(!keep) }}
        >
          <Checkbox
            checked={keep}
            disabled={!hasFilters}
            onCheckedChange={(v) => setKeepFilters(v === true)}
            onClick={(e) => e.stopPropagation()}
            className="mt-0.5 h-5 w-5 rounded-[6px]"
            aria-label="保留当前筛选条件"
            data-testid="export-keep-filters"
          />
          <span className="min-w-0">
            <span className="inline-flex items-center gap-1">
              <FilterIcon className="h-3.5 w-3.5" />
              保留当前筛选条件
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {hasFilters ? (
                <>
                  导出结果仅包含满足以下条件的数据，筛选条件也会写入 CSV 文件末尾：
                  <span className="mt-1 block space-y-0.5">
                    {(filterChips || []).map((c, i) => (
                      <span key={i} className="block truncate" data-testid={`export-filter-chip-${i}`}>{c}</span>
                    ))}
                  </span>
                </>
              ) : (
                '当前没有筛选条件，无需保留。'
              )}
            </span>
          </span>
        </div>

        <div
          className="flex cursor-pointer items-start gap-2.5 rounded-[var(--r-dialog-ctrl)] border bg-card/60 p-3 text-sm"
          onClick={() => setAllColumns(!allColumns)}
        >
          <Checkbox
            checked={allColumns}
            onCheckedChange={(v) => setAllColumns(v === true)}
            onClick={(e) => e.stopPropagation()}
            className="mt-0.5 h-5 w-5 rounded-[6px]"
            aria-label="包含当前隐藏的普通列"
            data-testid="export-all-columns"
          />
          <span>
            包含当前隐藏的普通列
            <span className="block text-xs text-muted-foreground">未勾选时仅导出当前显示的列；被敏感列规则隐藏的列在任何情况下都不会导出。</span>
          </span>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={doExport} disabled={loading || !canExport} data-testid="export-confirm">
            {loading ? <Spinner /> : <Download className="h-4 w-4" />}
            开始导出
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
