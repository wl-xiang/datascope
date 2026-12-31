import { useState } from 'react'
import { api } from '../lib/api'
import type { Filter, Sort } from '../lib/types'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Alert, Spinner } from './ui'
import { toastSuccess } from './toast'
import { Download, FileSpreadsheet } from 'lucide-react'

export default function ExportDialog({
  open, onOpenChange, dsId, schema, table, filters, sorts, canExport,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  dsId: string
  schema: string
  table: string
  filters: Filter[]
  sorts: Sort[]
  canExport: boolean
}) {
  const [allColumns, setAllColumns] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function doExport() {
    setLoading(true)
    setError('')
    try {
      const { blob, filename } = await api.exportCsv(dsId, schema, table, { filters, sorts, all_columns: allColumns })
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
      toastSuccess(`已导出 ${filename}`)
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
          <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-full bg-primary/12 text-primary">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <DialogTitle>导出 CSV</DialogTitle>
          <DialogDescription>
            将按照当前筛选条件与排序导出数据（UTF-8 编码，兼容 Excel 打开）。{filters.length > 0 ? `当前包含 ${filters.length} 个筛选条件。` : '当前没有筛选条件，将导出全部数据。'}
          </DialogDescription>
        </DialogHeader>
        {!canExport && (
          <Alert variant="warning">当前账号没有该数据源的导出权限，请联系管理员开通。</Alert>
        )}
        {error && <Alert variant="destructive">{error}</Alert>}
        <label className="flex cursor-pointer items-start gap-2 rounded-[var(--r-dialog-ctrl)] border bg-card/60 p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
            checked={allColumns}
            onChange={(e) => setAllColumns(e.target.checked)}
            data-testid="export-all-columns"
          />
          <span>
            包含当前隐藏的普通列
            <span className="block text-xs text-muted-foreground">未勾选时仅导出当前显示的列；被敏感列规则隐藏的列在任何情况下都不会导出。</span>
          </span>
        </label>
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
