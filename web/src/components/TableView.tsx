import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Column, Connection, Filter, Sort, TablePref, EditIssue, EditResultItem } from '../lib/types'
import { useEditStore } from '../store/editStore'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter,
  AlertDialogCancel, AlertDialogAction, AlertDialogTrigger,
  Alert, Badge, Button, Checkbox, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  Popover, PopoverTrigger, PopoverContent, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Tooltip, TooltipTrigger, TooltipContent, Spinner, cn, Input,
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from './ui'
import { toastError, toastSuccess } from './toast'
import FilterBuilder from './FilterBuilder'
import EditDrawer from './EditDrawer'
import ExportDialog from './ExportDialog'
import {
  copyValueFor, displayFilterChip, formatCell, isIntegerColumn,
  buildHeaderText, parseHeaderParts, formatHeaderParts, DEFAULT_HEADER_PARTS, HeaderParts,
} from '../lib/format'
import { copyText } from '../lib/clipboard'
import {
  AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Copy, Download, Filter as FilterIcon,
  Pencil, Plus, RefreshCw, RotateCcw, Trash2, ArrowDownAZ, X, ShieldOff, EyeOff, SlidersHorizontal, Check,
  Maximize2, Type, Info,
} from 'lucide-react'

function normalizePref(p: TablePref | null | undefined): TablePref {
  return {
    default_sort_column: (p && p.default_sort_column) || '',
    default_sort_dir: ((p && p.default_sort_dir) || '') as any,
    columns_visible: p && p.columns_visible ? p.columns_visible : null,
    column_widths: (p && p.column_widths) || {},
    header_display: (p && p.header_display) || 'default',
    last_filters: p && Array.isArray(p.last_filters) ? p.last_filters : null,
  }
}

function prefPayload(p: TablePref): Partial<TablePref> {
  return {
    default_sort_column: p.default_sort_column || '',
    default_sort_dir: (p.default_sort_dir || '') as TablePref['default_sort_dir'],
    columns_visible: p.columns_visible,
    column_widths: p.column_widths || {},
    header_display: p.header_display || 'default',
  }
}

function defaultColWidth(col: Column): number {
  switch (col.kind) {
    case 'number': return 130
    case 'bool': return 90
    case 'date': return 116
    case 'datetime': return 168
    case 'json': return 220
    case 'binary': return 130
    default: return col.length > 0 && col.length <= 16 ? 130 : 180
  }
}

function Confirm({
  open, onOpenChange, title, description, confirmText, onConfirm, destructive, testId,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  title: string
  description: React.ReactNode
  confirmText: string
  onConfirm: () => void
  destructive?: boolean
  testId?: string
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="text-sm text-muted-foreground">{description}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline">取消</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant={destructive ? 'destructive' : 'default'} onClick={onConfirm} data-testid={testId}>{confirmText}</Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default function TableView({
  dsId, schema, table, dsInfo,
}: {
  dsId: string
  schema: string
  table: string
  dsInfo?: Connection
}) {
  const qc = useQueryClient()

  /* ---------- meta queries ---------- */
  const columnsQuery = useQuery({
    queryKey: ['columns', dsId, schema, table],
    queryFn: () => api.columns(dsId, schema, table),
  })
  const prefQuery = useQuery({
    queryKey: ['pref', dsId, schema, table],
    queryFn: () => api.getPref(dsId, schema, table),
  })
  const columns = columnsQuery.data?.items || []
  const pkNames = columnsQuery.data?.primary_key || []
  const colByName: Record<string, Column> = useMemo(() => {
    const m: Record<string, Column> = {}
    columns.forEach((c) => { m[c.name] = c })
    return m
  }, [columns])

  /* ---------- preferences (local mirror + persistence) ---------- */
  const prefRef = useRef<TablePref | null>(null)
  const [pref, setPrefState] = useState<TablePref | null>(null)
  const [prefReady, setPrefReady] = useState(false)
  const [savedFilters, setSavedFilters] = useState<Filter[]>([])
  const initRef = useRef(false)
  const saveTimer = useRef<number | null>(null)

  useEffect(() => {
    if (initRef.current) return
    if (prefQuery.isSuccess) {
      initRef.current = true
      const p = normalizePref(prefQuery.data)
      prefRef.current = p
      setPrefState(p)
      // 上次筛选只用于“恢复上次筛选”，打开时不自动应用（FR-BROWSE-21）
      setSavedFilters(p.last_filters && p.last_filters.length > 0 ? p.last_filters : [])
      setAppliedFilters([])
      setPrefReady(true)
    } else if (prefQuery.isError) {
      initRef.current = true
      const p = normalizePref(null)
      prefRef.current = p
      setPrefState(p)
      setPrefReady(true)
    }
  }, [prefQuery.isSuccess, prefQuery.isError, prefQuery.data])

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    }
  }, [])

  const updatePref = useCallback(
    (updater: (p: TablePref) => TablePref, mode: 'none' | 'debounce' | 'now' = 'debounce'): Promise<void> => {
      const cur = prefRef.current
      if (!cur) return Promise.resolve()
      const next = updater(cur)
      prefRef.current = next
      setPrefState(next)
      if (mode === 'none') return Promise.resolve()
      const doSave = (): Promise<void> =>
        api.putPref(dsId, schema, table, prefPayload(next)).then(() => {}).catch((e: any) => {
          toastError('保存表偏好失败：' + (e?.message || '未知错误'))
        })
      if (mode === 'now') {
        if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null }
        return doSave()
      }
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null
        doSave()
      }, 500)
      return Promise.resolve()
    },
    [dsId, schema, table],
  )

  /* ---------- query state ---------- */
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [sorts, setSorts] = useState<Sort[]>([])
  const [appliedFilters, setAppliedFilters] = useState<Filter[]>([])
  const [filterOpen, setFilterOpen] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const dataQuery = useQuery({
    queryKey: ['query', dsId, schema, table, page, pageSize, JSON.stringify(sorts), JSON.stringify(appliedFilters)],
    queryFn: ({ signal }) => api.query(dsId, schema, table, { page, page_size: pageSize, sorts, filters: appliedFilters }, signal),
    enabled: prefReady && columnsQuery.isSuccess,
    placeholderData: keepPreviousData,
    // 每次切换筛选/排序/分页都要真实请求服务端：查询成功后服务端会刷新 last_filters（FR-BROWSE-21）
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const countQuery = useQuery({
    queryKey: ['count', dsId, schema, table, JSON.stringify(appliedFilters)],
    queryFn: () => api.count(dsId, schema, table, appliedFilters),
    enabled: prefReady && columnsQuery.isSuccess,
    staleTime: 0,
    refetchOnMount: 'always',
  })

  const data = dataQuery.data
  const rows = data?.rows || []
  const total = countQuery.data ? countQuery.data.count : null
  const totalPages = total !== null ? Math.max(1, Math.ceil(total / pageSize)) : null
  const tableTitle = columnsQuery.data?.table_display_name || table

  useEffect(() => {
    setSelected(new Set())
  }, [page, pageSize, JSON.stringify(sorts), JSON.stringify(appliedFilters)])

  /* ---------- 表格可视宽度：空状态按钮需固定在可见区域中央 ---------- */
  const scrollRef = useRef<HTMLDivElement>(null)
  const [viewportW, setViewportW] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setViewportW(el.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /* ---------- edit store ---------- */
  const editsMap = useEditStore((s) => s.edits)
  const deletesMap = useEditStore((s) => s.deletes)
  const setCell = useEditStore((s) => s.setCell)
  const undoCell = useEditStore((s) => s.undoCell)
  const undoDelete = useEditStore((s) => s.undoDelete)
  const markErrors = useEditStore((s) => s.markErrors)
  const clearAll = useEditStore((s) => s.clearAll)
  const resetForTable = useEditStore((s) => s.resetForTable)
  const tableKey = `${dsId}|${schema}|${table}`

  useEffect(() => {
    resetForTable(tableKey)
  }, [tableKey, resetForTable])

  let pendingCells = 0
  Object.keys(editsMap).forEach((k) => { pendingCells += Object.keys(editsMap[Number(k)].changes).length })
  const pendingDeletes = Object.keys(deletesMap).length
  const pendingTotal = pendingCells + pendingDeletes

  /* ---------- dialogs & transient UI ---------- */
  const [drawer, setDrawer] = useState<{ rowIndex: number; column: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null)
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitDetails, setSubmitDetails] = useState<string[]>([])
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [defaultSortOpen, setDefaultSortOpen] = useState(false)
  const [dsCol, setDsCol] = useState('')
  const [dsDir, setDsDir] = useState<'asc' | 'desc'>('asc')
  const [fullText, setFullText] = useState<{ title: string; text: string } | null>(null)
  const [jumpTo, setJumpTo] = useState('')
  // 列显隐待应用状态（null = 与已保存一致）
  const [pendingVisible, setPendingVisible] = useState<string[] | null>(null)
  const [colsOpen, setColsOpen] = useState(false)
  const [hdrOpen, setHdrOpen] = useState(false)

  /* ---------- derived ---------- */
  const allNames = columns.map((c) => c.name)
  // 已保存的列显隐（来自表偏好）
  const savedVisibleNames: string[] | null = useMemo(() => {
    if (!pref) return null
    if (!pref.columns_visible) return null
    const filtered = pref.columns_visible.filter((n) => allNames.indexOf(n) >= 0)
    if (filtered.length === 0) return null
    return filtered
  }, [pref && pref.columns_visible ? pref.columns_visible.join('\u0001') : '', allNames.join('\u0001')])

  // 生效的列显隐：存在待应用变更时以待应用为准（表格即时预览，保存仍需点"应用"）
  const activeVisibleNames: string[] | null = pendingVisible !== null ? pendingVisible : savedVisibleNames

  const visibleCols = useMemo(() => {
    if (activeVisibleNames === null) return columns
    return columns.filter((c) => activeVisibleNames.indexOf(c.name) >= 0)
  }, [columns, activeVisibleNames])
  const visibleColNames = visibleCols.map((c) => c.name)

  const pkCols = useMemo(() => columns.filter((c) => pkNames.indexOf(c.name) >= 0), [columns, pkNames])
  const editableCols = useMemo(() => columns.filter((c) => c.editable && !c.masked), [columns])

  const writable = !!columnsQuery.data?.editable && !dsInfo?.read_only
  const canExport = columnsQuery.data && columnsQuery.data.can_export !== undefined ? !!columnsQuery.data.can_export : !!dsInfo?.can_export
  const maskedCount = columns.filter((c) => c.masked).length
  const filterableCols = columns.filter((c) => !c.masked && c.kind !== 'binary')

  /* ---------- guards ---------- */
  function withGuard(fn: () => void) {
    if (pendingTotal > 0) setPendingAction(() => fn)
    else fn()
  }

  function refreshAll() {
    dataQuery.refetch()
    countQuery.refetch()
    columnsQuery.refetch()
  }

  function goPage(n: number) {
    withGuard(() => {
      setPage(n)
    })
  }

  function jumpPage() {
    const n = parseInt(jumpTo, 10)
    if (!n || n < 1) return
    const max = totalPages
    const target = max ? Math.min(n, max) : n
    withGuard(() => setPage(target))
    setJumpTo('')
  }

  function applyFilters(f: Filter[]) {
    withGuard(() => {
      setAppliedFilters(f)
      setPage(1)
      if (f.length > 0) {
        setSavedFilters(f)
        if (prefRef.current) prefRef.current = { ...prefRef.current, last_filters: f }
      }
    })
  }

  function restoreFilters() {
    if (savedFilters.length === 0) return
    withGuard(() => {
      setAppliedFilters(savedFilters)
      setPage(1)
    })
  }

  function removeFilter(idx: number) {
    withGuard(() => {
      setAppliedFilters(appliedFilters.filter((_, i) => i !== idx))
      setPage(1)
    })
  }

  function clearFilters() {
    withGuard(() => {
      setAppliedFilters([])
      setPage(1)
    })
  }

  function changeSort(col: Column, e?: React.MouseEvent) {
    if (col.masked || col.kind === 'binary') return
    const cur = sorts.filter((s) => s.column === col.name)[0]
    const shift = !!(e && e.shiftKey)
    let next: Sort[] = []
    if (shift) {
      // Shift+点击：追加/切换多列排序（FR-BROWSE-05）
      if (!cur) next = [...sorts, { column: col.name, dir: 'asc' }]
      else if (cur.dir === 'asc') next = sorts.map((s) => (s.column === col.name ? { ...s, dir: 'desc' as const } : s))
      else next = sorts.filter((s) => s.column !== col.name)
    } else {
      if (!cur) next = [{ column: col.name, dir: 'asc' }]
      else if (cur.dir === 'asc') next = [{ column: col.name, dir: 'desc' }]
      else next = []
    }
    withGuard(() => {
      setSorts(next)
      setPage(1)
    })
  }

  /* ---------- column visibility / widths ---------- */
  /**
   * 列显隐改为"先勾选、后应用"：勾选只改本地待应用状态，不发请求；
   * 点"应用"才一次性写入表偏好，避免每勾一列就打一次接口。
   */
  function toggleColumn(name: string) {
    const cur = activeVisibleNames === null ? allNames.slice() : activeVisibleNames.slice()
    let next: string[]
    if (cur.indexOf(name) >= 0) next = cur.filter((n) => n !== name)
    else next = allNames.filter((n) => cur.indexOf(n) >= 0 || n === name)
    if (next.length === 0) {
      toastError('至少保留一列显示')
      return
    }
    setPendingVisible(next)
  }

  async function applyColumns() {
    if (pendingVisible === null) return
    const next = pendingVisible
    await updatePref((p) => ({ ...p, columns_visible: next }), 'now')
    setPendingVisible(null)
    setColsOpen(false)
    toastSuccess(`已应用列显示设置（显示 ${next.length} / ${allNames.length} 列）`)
  }

  function resetColumns() {
    setPendingVisible(null)
  }

  /* ---------- 表头显示内容（字段名 / 字段注释 / 字段类型提示） ---------- */
  const headerParts: HeaderParts = useMemo(
    () => parseHeaderParts(pref && pref.header_display),
    [pref && pref.header_display]
  )
  const headerIsDefault = !pref || !pref.header_display || pref.header_display === 'default'
  const headerSelectedCount = [headerParts.name, headerParts.comment, headerParts.type].filter(Boolean).length
  const headerPartsText = headerSelectedCount === 3
    ? '字段名 + 字段注释（类型悬停提示）'
    : ([
      headerParts.name ? '字段名' : '',
      headerParts.comment ? '字段注释' : '',
      headerParts.type ? '字段类型' : '',
    ].filter(Boolean).join(' + ') || '默认')

  async function applyHeaderParts(next: HeaderParts) {
    if (!next.name && !next.comment) {
      toastError('字段名与字段注释至少需要保留一项')
      return
    }
    await updatePref((p) => ({ ...p, header_display: formatHeaderParts(next) }), 'now')
  }

  function toggleHeaderPart(key: keyof HeaderParts) {
    void applyHeaderParts({ ...headerParts, [key]: !headerParts[key] })
  }

  /* ---------- cell copy ---------- */
  async function copyCell(col: Column, value: any) {
    const text = copyValueFor(col, value)
    const ok = await copyText(text)
    const label = col.display_name || col.label || col.name
    if (ok) toastSuccess(text === '' ? `已复制「${label}」的空值` : `已复制「${label}」的值`)
    else toastError('复制失败，请手动选中单元格内容后按 Ctrl+C 复制')
  }

  const colWidth = (col: Column) => {
    const w = pref && pref.column_widths ? pref.column_widths[col.name] : 0
    return w && w >= 60 ? w : defaultColWidth(col)
  }

  function startResize(e: React.MouseEvent, col: Column) {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startW = colWidth(col)
    let lastW = startW
    const onMove = (ev: MouseEvent) => {
      lastW = Math.max(60, Math.min(900, Math.round(startW + ev.clientX - startX)))
      updatePref((p) => ({ ...p, column_widths: { ...(p.column_widths || {}), [col.name]: lastW } }), 'none')
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      updatePref((p) => ({ ...p, column_widths: { ...(p.column_widths || {}), [col.name]: lastW } }), 'now')
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  /* ---------- default sort ---------- */
  function openDefaultSort(open: boolean) {
    setDefaultSortOpen(open)
    if (open && pref) {
      const col = pref.default_sort_column || ''
      if (col && !columns.some((c) => c.name === col)) {
        setDsCol('')
      } else {
        setDsCol(col)
      }
      setDsDir(pref.default_sort_dir === 'desc' ? 'desc' : 'asc')
    }
  }

  async function saveDefaultSort(col: string, dirOverride?: 'asc' | 'desc') {
    const dir = col ? (dirOverride || dsDir) : ''
    await updatePref((p) => ({ ...p, default_sort_column: col, default_sort_dir: dir as any }), 'now')
    setDefaultSortOpen(false)
    if (sorts.length === 0) {
      await qc.invalidateQueries({ queryKey: ['query', dsId, schema, table] })
    }
    toastSuccess(col ? `已保存默认排序：${(colByName[col] && (colByName[col].display_name || colByName[col].label || col)) || col} ${dir === 'asc' ? '升序' : '降序'}` : '已清除默认排序')
  }

  /* ---------- PK / edit helpers ---------- */
  function extractPK(row: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {}
    pkCols.forEach((c) => {
      out[c.name] = row[c.name] === undefined ? null : row[c.name]
    })
    return out
  }

  function queueDeleteRow(idx: number, deferClose?: boolean) {
    const row = rows[idx]
    if (!row) return
    const st = useEditStore.getState()
    const existing = st.edits[idx]
    if (existing) {
      Object.keys(existing.changes).forEach((colName) => st.undoCell(idx, colName))
    }
    const pk = extractPK(row)
    const label = pkCols.map((c) => `${c.name}=${row[c.name]}`).join(', ') || `第 ${idx + 1} 行`
    st.addDelete(idx, pk, label)
    if (!deferClose) setDeleteTarget(null)
  }

  function queueBatchDelete() {
    const sel = Array.from(selected).sort((a, b) => a - b)
    sel.forEach((idx) => {
      if (!deletesMap[idx] && rows[idx]) queueDeleteRow(idx, true)
    })
    setSelected(new Set())
    setBatchDeleteOpen(false)
  }

  function toggleRow(idx: number) {
    const next = new Set(selected)
    if (next.has(idx)) next.delete(idx)
    else next.add(idx)
    setSelected(next)
  }

  const allSelected = rows.length > 0 && rows.every((_, i) => selected.has(i))
  const someSelected = rows.some((_, i) => selected.has(i))

  function toggleAll() {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(rows.map((_, i) => i)))
  }

  /* ---------- submit ---------- */
  async function doSubmit() {
    if (submitting) return
    setSubmitting(true)
    setSubmitError('')
    setSubmitDetails([])
    const editList = Object.values(editsMap).sort((a, b) => a.rowIndex - b.rowIndex)
    const delList = Object.values(deletesMap).sort((a, b) => a.rowIndex - b.rowIndex)
    const body = {
      updates: editList.map((e, i) => ({ index: i, row_index: e.rowIndex, pk: e.pk, changes: e.changes, original: e.original })),
      deletes: delList.map((d, i) => ({ index: i, row_index: d.rowIndex, pk: d.pk })),
    }
    try {
      const res = await api.submitEdits(dsId, schema, table, body)
      toastSuccess(`提交成功：修改 ${res.applied_updates} 行，删除 ${res.applied_deletes} 行`)
      clearAll()
      setSelected(new Set())
      setSubmitOpen(false)
      setSubmitError('')
      setSubmitDetails([])
      dataQuery.refetch()
      countQuery.refetch()
      columnsQuery.refetch()
    } catch (err: any) {
      const details = err && err.details
      const editErrs: Record<number, string> = {}
      const delErrs: Record<number, string> = {}
      const msgs: string[] = []
      if (Array.isArray(details)) {
        details.forEach((it: EditIssue & EditResultItem) => {
          if (it.status === 'ok' || it.status === 'rolled_back') return
          const msg = it.message || it.code || '提交失败'
          if (it.kind === 'delete') {
            delErrs[it.row_index] = delErrs[it.row_index] ? delErrs[it.row_index] + '；' + msg : msg
          } else {
            editErrs[it.row_index] = editErrs[it.row_index] ? editErrs[it.row_index] + '；' + msg : msg
          }
          if (it.status !== 'failed' || it.message) {
            if (msgs.indexOf(msg) < 0) msgs.push(msg)
          }
        })
      }
      markErrors(editErrs, delErrs)
      setSubmitError((err && err.message) || '提交失败，请稍后重试')
      setSubmitDetails(msgs)
      setSubmitOpen(false)
      toastError((err && err.message) || '提交失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  function discardAllAndRefresh() {
    clearAll()
    setSelected(new Set())
    setSubmitError('')
    setSubmitDetails([])
    refreshAll()
  }

  /* ---------- render helpers ---------- */
  const defaultSort = pref && pref.default_sort_column ? { column: pref.default_sort_column, dir: pref.default_sort_dir || 'asc' } : null
  const canRestoreFilters = savedFilters.length > 0 && JSON.stringify(savedFilters) !== JSON.stringify(appliedFilters)
  const queryErr: any = dataQuery.error
  const effectiveCols = visibleCols.length > 0 ? visibleCols : columns
  const tableMinWidth = 56 + effectiveCols.reduce((n, c) => n + colWidth(c), 0) + (writable ? 84 : 0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* title + toolbar */}
      <div className="ds-toolbar flex flex-col gap-2 border-b bg-card/55 px-4 pb-2.5 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <h2 className="truncate text-base font-semibold" data-testid="table-title" title={tableTitle}>
              {columnsQuery.isLoading ? table : tableTitle}
            </h2>
            {tableTitle !== table && <span className="truncate font-mono text-xs text-muted-foreground">{table}</span>}
            {schema && <Badge variant="outline" className="font-mono text-[10px]">{schema}</Badge>}
            {writable ? (
              <Badge variant="success" data-testid="badge-writable">可编辑</Badge>
            ) : (
              <Badge variant="muted" data-testid="badge-readonly">
                {columnsQuery.data && !columnsQuery.data.editable && pkNames.length === 0 ? '只读 · 无主键' : '只读'}
              </Badge>
            )}
            {maskedCount > 0 && (
              <Badge variant="warning" title="当前账号对部分列仅可见脱敏值，且不可筛选、排序和编辑">
                <ShieldOff className="h-3 w-3" />{maskedCount} 个脱敏列
              </Badge>
            )}
            {dataQuery.isFetching && <Spinner className="h-3.5 w-3.5 text-muted-foreground" />}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant={filterOpen || appliedFilters.length > 0 ? 'default' : 'outline'}
              size="sm"
              onClick={() => setFilterOpen(!filterOpen)}
              data-testid="btn-filter"
              disabled={columns.length === 0}
            >
              <FilterIcon className="h-3.5 w-3.5" />筛选
              {appliedFilters.length > 0 && <span className="ml-0.5 rounded-full bg-white/25 px-1.5 text-[10px]">{appliedFilters.length}</span>}
            </Button>

            <DropdownMenu open={colsOpen} onOpenChange={setColsOpen}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" data-testid="btn-columns" disabled={columns.length === 0}>
                  <Columns3 className="h-3.5 w-3.5" />列显示
                  {pendingVisible !== null && (
                    <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 text-[10px] text-primary" data-testid="cols-pending-badge">待应用</span>
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 overflow-hidden p-0">
                <div className="max-h-[300px] overflow-y-auto p-1 ds-scroll">
                  {columns.map((c) => {
                    const vis = effectiveCols.some((v) => v.name === c.name)
                    return (
                      <DropdownMenuItem
                        key={c.name}
                        data-testid={`col-toggle-${c.name}`}
                        onSelect={(e) => { e.preventDefault(); toggleColumn(c.name) }}
                      >
                        <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', vis ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                          {vis && <Check className="h-3 w-3" strokeWidth={3} />}
                        </span>
                        <span className="truncate flex-1">{c.display_name || c.label || c.name}</span>
                        {c.masked && <EyeOff className="h-3 w-3 shrink-0 text-muted-foreground" />}
                      </DropdownMenuItem>
                    )
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 border-t px-2 py-1.5">
                  <span className="truncate text-[11px] text-muted-foreground" data-testid="cols-hint">
                    {pendingVisible === null ? '勾选后点“应用”保存' : `已选 ${pendingVisible.length} 列，未保存`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={pendingVisible === null} onClick={resetColumns} data-testid="cols-reset">撤销</Button>
                    <Button size="sm" className="h-7 px-2 text-xs" disabled={pendingVisible === null} onClick={applyColumns} data-testid="cols-apply">应用</Button>
                  </div>
                </div>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu open={hdrOpen} onOpenChange={setHdrOpen}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" data-testid="btn-header-display" disabled={columns.length === 0} title="配置表头显示内容：字段名、字段注释与字段类型提示">
                  <Type className="h-3.5 w-3.5" />表头显示
                  {!headerIsDefault && (
                    <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 text-[10px] text-primary" data-testid="hdr-custom-badge">自定义</span>
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 overflow-hidden p-0">
                <div className="p-1">
                  <DropdownMenuItem
                    data-testid="hdr-preset-default"
                    onSelect={(e) => { e.preventDefault(); void applyHeaderParts({ ...DEFAULT_HEADER_PARTS }) }}
                  >
                    <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', headerIsDefault ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                      {headerIsDefault && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate flex-1">默认（字段名 + 字段注释 + 类型提示）</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    data-testid="hdr-part-name"
                    onSelect={(e) => { e.preventDefault(); toggleHeaderPart('name') }}
                  >
                    <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', headerParts.name ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                      {headerParts.name && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate flex-1">字段名（原始字段名）</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="hdr-part-comment"
                    onSelect={(e) => { e.preventDefault(); toggleHeaderPart('comment') }}
                  >
                    <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', headerParts.comment ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                      {headerParts.comment && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate flex-1">字段注释（显示名 / 备注）</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="hdr-part-type"
                    onSelect={(e) => { e.preventDefault(); toggleHeaderPart('type') }}
                  >
                    <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', headerParts.type ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                      {headerParts.type && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className="truncate flex-1">字段类型（空间不足时以悬停提示显示）</span>
                  </DropdownMenuItem>
                </div>
                <div className="flex items-center justify-between gap-2 border-t px-2 py-1.5">
                  <span className="truncate text-[11px] text-muted-foreground" data-testid="hdr-summary">
                    当前：{headerPartsText}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground/80">按表记忆</span>
                </div>
                <div className="border-t px-2 py-1.5 text-[10px] leading-relaxed text-muted-foreground">
                  字段名与字段注释至少保留一项；两项同时勾选时直接显示，三项全选时字段类型改为悬停提示。
                </div>
              </DropdownMenuContent>
            </DropdownMenu>

            <Popover open={defaultSortOpen} onOpenChange={openDefaultSort}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" data-testid="btn-default-sort" disabled={columns.length === 0}>
                  <ArrowDownAZ className="h-3.5 w-3.5" />默认排序
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72">
                <div className="mb-3 text-sm font-semibold">默认排序设置</div>
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">排序字段</span>
                    <Select value={dsCol || '__none__'} onValueChange={(v) => setDsCol(v === '__none__' ? '' : v)}>
                      <SelectTrigger data-testid="ds-col"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">不设置默认排序</SelectItem>
                        {columns.filter((c) => !c.masked && c.kind !== 'binary').map((c) => (
                          <SelectItem key={c.name} value={c.name}>{c.display_name || c.label || c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">排序方向</span>
                    <Select value={dsDir} onValueChange={(v) => setDsDir(v as 'asc' | 'desc')} disabled={!dsCol}>
                      <SelectTrigger data-testid="ds-dir"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="asc">升序</SelectItem>
                        <SelectItem value="desc">降序</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {defaultSort && (
                        <Button variant="ghost" size="sm" onClick={() => saveDefaultSort('')} data-testid="ds-clear">清除</Button>
                      )}
                      {sorts.length > 0 && (
                        <Button variant="outline" size="sm" onClick={() => saveDefaultSort(sorts[0].column, sorts[0].dir === 'desc' ? 'desc' : 'asc')} data-testid="ds-use-current" title="把当前排序的第一个字段设为默认排序">设为当前排序</Button>
                      )}
                    </div>
                    <Button size="sm" onClick={() => saveDefaultSort(dsCol)} data-testid="ds-save">保存</Button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <Button variant="outline" size="sm" onClick={() => withGuard(refreshAll)} data-testid="btn-refresh">
              <RefreshCw className={cn('h-3.5 w-3.5', dataQuery.isFetching && 'ds-spin')} />刷新
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExportOpen(true)}
              disabled={!canExport || columns.length === 0}
              title={canExport ? '导出当前筛选结果为 CSV' : '当前账号没有该数据源的导出权限'}
              data-testid="btn-export"
            >
              <Download className="h-3.5 w-3.5" />导出
            </Button>
          </div>
        </div>

        {/* filter panel */}
        {filterOpen && (
          <div className="pt-1">
            <FilterBuilder
              columns={columns}
              applied={appliedFilters}
              onApply={applyFilters}
              onClose={() => setFilterOpen(false)}
            />
          </div>
        )}

        {/* applied filter chips / default sort info */}
        {(appliedFilters.length > 0 || defaultSort || (data && data.default_sort_applied) || canRestoreFilters) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {canRestoreFilters && (
              <button
                type="button"
                onClick={restoreFilters}
                data-testid="btn-restore-filters"
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-primary/40 px-2.5 py-0.5 text-xs text-primary hover:bg-primary/10"
              >
                <RotateCcw className="h-3 w-3" />恢复上次筛选
              </button>
            )}
            {appliedFilters.map((f, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/8 py-0.5 pl-2.5 pr-1 text-xs" data-testid={`filter-chip-${i}`}>
                {displayFilterChip(f, colByName[f.column])}
                <button type="button" onClick={() => removeFilter(i)} className="rounded-full p-0.5 hover:bg-primary/20" aria-label="移除筛选条件" data-testid={`filter-chip-remove-${i}`}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {appliedFilters.length > 0 && (
              <button type="button" onClick={clearFilters} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" data-testid="filter-clear-all">
                清空筛选
              </button>
            )}
            {defaultSort && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground" title="未手动排序时自动应用的默认排序">
                默认排序：{defaultSort.column} {defaultSort.dir === 'desc' ? '↓' : '↑'}
                <button type="button" onClick={() => saveDefaultSort('')} className="rounded-full p-0.5 hover:bg-background/70" aria-label="清除默认排序">
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
            {data && data.default_sort_applied && sorts.length === 0 && (
              <span className="text-[11px] text-muted-foreground" data-testid="default-sort-applied">已应用默认排序</span>
            )}
          </div>
        )}
      </div>

      {/* error / warning banners */}
      <div className="flex flex-col gap-1.5 px-4 pt-2">
        {dataQuery.isError && data && (
          <Alert variant="destructive" data-testid="query-error-banner">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium">查询失败：{queryErr?.message || '未知错误'}</div>
                <div className="mt-0.5 text-xs opacity-90">当前表格保留展示上一次查询结果，请调整条件或点击重试。</div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={() => dataQuery.refetch()}>重试</Button>
                {appliedFilters.length > 0 && (
                  <Button variant="outline" size="sm" onClick={clearFilters}>清空筛选条件</Button>
                )}
              </div>
            </div>
          </Alert>
        )}
        {submitError && (
          <Alert variant="destructive" onClose={() => { setSubmitError(''); setSubmitDetails([]) }}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium" data-testid="submit-error">{submitError}</div>
                {submitDetails.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-xs">
                    {submitDetails.slice(0, 6).map((m, i) => <li key={i}>{m}</li>)}
                    {submitDetails.length > 6 && <li>… 另有 {submitDetails.length - 6} 条错误</li>}
                  </ul>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={discardAllAndRefresh} data-testid="btn-discard-refresh">放弃修改并刷新</Button>
            </div>
          </Alert>
        )}
        {data && data.default_sort_invalid && (
          <Alert variant="warning">默认排序字段不可用（可能已被隐藏或删除），本次查询已忽略默认排序，请重新设置。</Alert>
        )}
        {data && data.warnings && data.warnings.length > 0 && (
          <Alert variant="warning">{data.warnings.join('；')}</Alert>
        )}
      </div>

      {/* data table */}
      <div ref={scrollRef} className="relative flex-1 overflow-auto ds-scroll" style={{ paddingBottom: pendingTotal > 0 ? 92 : 0 }}>
        {columnsQuery.isError && (
          <div className="p-6">
            <Alert variant="destructive">加载表结构失败：{(columnsQuery.error as any)?.message || '未知错误'}</Alert>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => columnsQuery.refetch()}>重试</Button>
          </div>
        )}
        {columnsQuery.isSuccess && dataQuery.isError && !data && (
          <div className="p-6" data-testid="query-error">
            <Alert variant="destructive">
              <div className="font-medium">查询失败：{queryErr?.message || '未知错误'}</div>
              <div className="mt-2 flex gap-2">
                <Button variant="outline" size="sm" onClick={() => dataQuery.refetch()}>重试</Button>
                {appliedFilters.length > 0 && <Button variant="outline" size="sm" onClick={clearFilters}>清空筛选条件</Button>}
              </div>
            </Alert>
          </div>
        )}
        {columnsQuery.isSuccess && (!dataQuery.isError || !!data) && (
          <div className="min-w-full overflow-x-auto">
            <table className="ds-table" style={{ minWidth: tableMinWidth, tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: 0 }} data-testid="data-table">
              <colgroup>
                <col style={{ width: 56 }} />
                {effectiveCols.map((c) => <col key={c.name} style={{ width: colWidth(c) }} />)}
                {writable && <col style={{ width: 84 }} />}
              </colgroup>
              <thead>
                <tr>
                  <th className="ds-th ds-sticky-head text-center">
                    {writable && rows.length > 0 ? (
                      <Checkbox
                        checked={allSelected ? true : (someSelected ? 'indeterminate' : false)}
                        onCheckedChange={toggleAll}
                        aria-label="全选本页"
                        data-testid="select-all"
                      />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">#</span>
                    )}
                  </th>
                  {effectiveCols.map((col) => {
                    const cur = sorts.filter((s) => s.column === col.name)[0]
                    const isDefaultSorted = !cur && sorts.length === 0 && data && data.default_sort_applied && data.sorts && data.sorts.some((s) => s.column === col.name && s.dir === (defaultSort ? defaultSort.dir : ''))
                    const sortable = !col.masked && col.kind !== 'binary'
                    const hdr = buildHeaderText(col, headerParts)
                    return (
                      <th
                        key={col.name}
                        className={cn('ds-th ds-sticky-head group', sortable && 'cursor-pointer select-none hover:bg-accent/60')}
                        onClick={(e) => sortable && changeSort(col, e)}
                        title={col.masked ? '脱敏字段不可筛选和排序' : (sortable ? `点击排序，Shift+点击追加多列排序 · ${col.comment || col.data_type}` : (col.comment || col.data_type))}
                        data-testid={`th-${col.name}`}
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          {col.primary_key && <span className="text-[10px] text-amber-500" title="主键">PK</span>}
                          {col.masked && <EyeOff className="h-3 w-3 shrink-0 text-muted-foreground" />}
                          {hdr.typeInTooltip ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="flex min-w-0 flex-1 items-center gap-1" data-testid={`th-name-${col.name}`}>
                                  <span className="truncate font-semibold">{hdr.primary}</span>
                                  <Info className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                <div className="space-y-0.5">
                                  <div>类型：{hdr.typeText}</div>
                                  <div className="text-[11px] text-muted-foreground">{col.nullable ? '可空' : '非空'} · 字段名 {col.name}</div>
                                </div>
                              </TooltipContent>
                            </Tooltip>
                          ) : (
                            <span className="truncate flex-1 font-semibold" data-testid={`th-name-${col.name}`}>{hdr.primary}</span>
                          )}
                          {cur && (cur.dir === 'asc' ? <ArrowUp className="h-3.5 w-3.5 shrink-0 text-primary" /> : <ArrowDown className="h-3.5 w-3.5 shrink-0 text-primary" />)}
                          {isDefaultSorted && (
                            <span className="inline-flex shrink-0 items-center text-muted-foreground" title="默认排序">
                              {defaultSort && defaultSort.dir === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />}
                            </span>
                          )}
                          {sortable && !cur && !isDefaultSorted && <ArrowUpDown className="h-3 w-3 shrink-0 opacity-25 group-hover:opacity-60" />}
                        </div>
                        <div className="truncate text-[10px] font-normal text-muted-foreground">
                          {hdr.secondary}
                        </div>
                        <span
                          className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                          onMouseDown={(e) => startResize(e, col)}
                          onClick={(e) => e.stopPropagation()}
                          title="拖动调整列宽"
                        />
                      </th>
                    )
                  })}
                  {writable && <th className="ds-th ds-sticky-head text-center">操作</th>}
                </tr>
              </thead>
              <tbody>
                {dataQuery.isLoading && !data && (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      <td className="ds-td"><div className="ds-skeleton h-4 w-5" /></td>
                      {effectiveCols.map((c) => (
                        <td key={c.name} className="ds-td"><div className="ds-skeleton h-4" style={{ width: '70%' }} /></td>
                      ))}
                      {writable && <td className="ds-td" />}
                    </tr>
                  ))
                )}
                {!dataQuery.isLoading && rows.length === 0 && !dataQuery.isError && (
                  <tr>
                    <td colSpan={effectiveCols.length + 1 + (writable ? 1 : 0)} className="py-16">
                      {/* 空状态内容按可见宽度 sticky 居中：列数/列宽变化时按钮不再左右漂移 */}
                      <div
                        className="flex flex-col items-center justify-center gap-3 px-4"
                        style={viewportW > 0 ? { position: 'sticky', left: 0, width: viewportW } : undefined}
                      >
                        <div className="text-sm text-muted-foreground" data-testid="empty-state">
                          {appliedFilters.length > 0 ? '没有符合当前筛选条件的数据' : '该数据表暂无数据'}
                        </div>
                        {appliedFilters.length > 0 && (
                          <Button variant="outline" size="sm" onClick={clearFilters} data-testid="empty-clear-filter">清空筛选条件</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((row, idx) => {
                  const edit = editsMap[idx]
                  const del = deletesMap[idx]
                  const rowErr = (edit && edit.error) || (del && del.error) || ''
                  return (
                    <tr
                      key={idx}
                      data-testid={`row-${idx}`}
                      className={cn(
                        'ds-row',
                        del && 'ds-row-deleted',
                        rowErr && 'ds-row-error',
                        edit && !del && 'ds-row-edited',
                      )}
                    >
                      <td className="ds-td ds-td-idx">
                        <div className="flex items-center justify-center gap-1">
                          {writable && !del && (
                            <Checkbox
                              checked={selected.has(idx)}
                              onCheckedChange={() => toggleRow(idx)}
                              aria-label={`选择第 ${idx + 1} 行`}
                              data-testid={`row-check-${idx}`}
                            />
                          )}
                          {del && <span className="text-[10px] text-destructive">删</span>}
                          {rowErr && (
                            <span className="inline-flex text-destructive" title={rowErr} data-testid={`row-error-${idx}`}>
                              <AlertCircle className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                      </td>
                      {effectiveCols.map((col) => {
                        const raw = row[col.name]
                        const hasPending = edit && Object.prototype.hasOwnProperty.call(edit.changes, col.name)
                        const disp = formatCell(col, raw)
                        const newDisp = hasPending ? formatCell(col, edit.changes[col.name]) : null
                        const editableCell = writable && !del && col.editable && !col.masked
                        // 放大查看：取当前展示值（有待提交修改时取修改后的值）
                        const zoomRaw = hasPending ? edit.changes[col.name] : raw
                        const zoomText = zoomRaw === null || zoomRaw === undefined
                          ? '空'
                          : (typeof zoomRaw === 'boolean' ? (zoomRaw ? '是' : '否') : String(zoomRaw))
                        return (
                          <td
                            key={col.name}
                            data-testid={`cell-${idx}-${col.name}`}
                            className={cn('ds-td group/cell relative', editableCell && 'ds-cell-editable', hasPending && 'ds-cell-pending')}
                            style={{ textAlign: disp.align }}
                            title={hasPending && newDisp ? `待提交：${disp.isNull ? '空' : disp.text} → ${newDisp.isNull ? '空' : newDisp.text}` : (disp.isNull ? '空' : disp.text)}
                            onDoubleClick={() => {
                              if (editableCell) setDrawer({ rowIndex: idx, column: col.name })
                            }}
                          >
                            {hasPending && newDisp ? (
                              <span className="flex items-center gap-1 min-w-0" style={{ justifyContent: disp.align === 'right' ? 'flex-end' : disp.align === 'center' ? 'center' : 'flex-start' }}>
                                <span className="text-[10px] leading-none text-primary">●</span>
                                <span className={cn('truncate font-mono text-xs font-medium text-primary', newDisp.isNull && 'italic')}>{newDisp.isNull ? '空' : newDisp.text}</span>
                                <span className="truncate text-[10px] text-muted-foreground line-through opacity-70">{disp.isNull ? '空' : disp.text}</span>
                              </span>
                            ) : (
                              <span className={cn('block truncate', disp.mono && 'font-mono text-xs', disp.isNull && 'italic text-muted-foreground/70 text-xs')}>
                                {disp.isNull ? '空' : (disp.text.length > 200 ? (
                                  <button
                                    type="button"
                                    className="block max-w-full truncate text-left underline decoration-dotted underline-offset-2"
                                    onClick={(e) => { e.stopPropagation(); setFullText({ title: col.display_name || col.label || col.name, text: disp.text }) }}
                                    title="点击查看全文"
                                  >
                                    {disp.text.slice(0, 200)}…
                                  </button>
                                ) : disp.text)}
                              </span>
                            )}
                            <button
                              type="button"
                              className={cn(
                                'pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md border bg-card/90 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:bg-accent hover:text-foreground focus:pointer-events-auto focus:opacity-100 group-hover/cell:pointer-events-auto group-hover/cell:opacity-100',
                                disp.align === 'right' ? 'left-9' : 'right-9',
                              )}
                              title="放大查看完整内容"
                              aria-label={`放大查看 ${col.display_name || col.label || col.name} 的完整内容`}
                              data-testid={`cell-zoom-${idx}-${col.name}`}
                              onClick={(e) => { e.stopPropagation(); setFullText({ title: col.display_name || col.label || col.name, text: zoomText }) }}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              <Maximize2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              className={cn(
                                'pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md border bg-card/90 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:bg-accent hover:text-foreground focus:pointer-events-auto focus:opacity-100 group-hover/cell:pointer-events-auto group-hover/cell:opacity-100',
                                disp.align === 'right' ? 'left-1' : 'right-1',
                              )}
                              title="复制该单元格的值"
                              aria-label={`复制 ${col.display_name || col.label || col.name} 的值`}
                              data-testid={`cell-copy-${idx}-${col.name}`}
                              onClick={(e) => { e.stopPropagation(); void copyCell(col, hasPending ? edit.changes[col.name] : raw) }}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              <Copy className="h-4 w-4" />
                            </button>
                          </td>
                        )
                      })}
                      {writable && (
                        <td className="ds-td ds-td-actions">
                          {del ? (
                            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => undoDelete(idx)} data-testid={`undo-delete-${idx}`}>
                              <RotateCcw className="h-3.5 w-3.5" />撤销
                            </Button>
                          ) : (
                            <div className="flex items-center justify-center gap-0.5">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                title={editableCols.length === 0 ? '没有可编辑的字段' : '编辑该行'}
                                disabled={editableCols.length === 0}
                                onClick={() => setDrawer({ rowIndex: idx, column: editableCols[0].name })}
                                data-testid={`row-edit-${idx}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                title={edit ? '该行有未提交的修改，删除将同时放弃这些修改' : '删除该行'}
                                onClick={() => setDeleteTarget(idx)}
                                data-testid={`row-delete-${idx}`}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                              </Button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* pagination */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card/55 px-4 py-2 text-xs" data-testid="pagination">
        <div className="flex items-center gap-3 text-muted-foreground">
          <span data-testid="total-count">
            共 {total !== null ? total : (countQuery.isLoading ? '…' : '—')} 行
          </span>
          {selected.size > 0 && writable && (
            <span className="flex items-center gap-2">
              <span className="text-foreground">已选 {selected.size} 行</span>
              <Button variant="destructive" size="sm" className="h-7 px-2 text-xs" onClick={() => setBatchDeleteOpen(true)} data-testid="batch-delete-btn">
                <Trash2 className="h-3 w-3" />删除所选
              </Button>
              <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelected(new Set())}>取消选择</button>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">每页</span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => {
              const n = parseInt(v, 10)
              withGuard(() => { setPageSize(n); setPage(1) })
            }}
          >
            <SelectTrigger className="h-7 w-[92px] text-xs" data-testid="page-size">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[20, 50, 100, 200, 500].map((n) => <SelectItem key={n} value={String(n)}>{n} 条</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon-sm" disabled={page <= 1 || dataQuery.isFetching} onClick={() => goPage(page - 1)} aria-label="上一页" data-testid="page-prev">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[148px] whitespace-nowrap text-center text-muted-foreground" data-testid="page-info">
            第 <span className="font-medium text-foreground">{page}</span> / {totalPages !== null ? totalPages : (data && data.has_more ? page + 1 + '+' : page)} 页
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!data || dataQuery.isFetching || (totalPages !== null ? page >= totalPages : !data.has_more)}
            onClick={() => goPage(page + 1)}
            aria-label="下一页"
            data-testid="page-next"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-1 flex items-center gap-1 text-muted-foreground">
            跳至
            <Input
              value={jumpTo}
              onChange={(e) => setJumpTo(e.target.value.replace(/[^0-9]/g, ''))}
              onKeyDown={(e) => { if (e.key === 'Enter') jumpPage() }}
              className="h-7 w-12 px-1 text-center text-xs"
              inputMode="numeric"
              aria-label="跳转到页码"
              data-testid="page-jump-input"
            />
            <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={jumpPage} data-testid="page-jump-btn">跳转</Button>
          </span>
        </div>
      </div>

      {/* floating pending bar */}
      {pendingTotal > 0 && (
        <div className="ds-action-bar fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl border px-4 py-3 shadow-xl" data-testid="action-bar">
          <span className="text-sm">
            待提交：<span className="font-semibold text-primary">{pendingCells}</span> 处修改
            {pendingDeletes > 0 && <>，<span className="font-semibold text-destructive">{pendingDeletes}</span> 行删除</>}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              clearAll()
              setSubmitError('')
              setSubmitDetails([])
            }}
            data-testid="btn-discard"
          >
            放弃全部
          </Button>
          <Button size="sm" onClick={() => setSubmitOpen(true)} disabled={submitting} data-testid="btn-submit-open">
            {submitting && <Spinner />}
            提交修改
          </Button>
        </div>
      )}

      {/* edit drawer */}
      {drawer && rows[drawer.rowIndex] && (
        <EditDrawer
          open={true}
          onOpenChange={(v) => { if (!v) setDrawer(null) }}
          rowIndex={drawer.rowIndex}
          initialColumn={drawer.column}
          editableColumns={editableCols}
          pkColumns={pkCols}
          row={rows[drawer.rowIndex]}
          pk={extractPK(rows[drawer.rowIndex])}
          queued={editsMap[drawer.rowIndex]}
          onQueue={(ri, pk, col, orig, nv) => { setCell(ri, pk, col, orig, nv) }}
          onUndo={(ri, col) => { undoCell(ri, col) }}
        />
      )}

      {/* confirm: delete one row */}
      <Confirm
        open={deleteTarget !== null}
        onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}
        title="确认删除该行？"
        description={(() => {
          if (deleteTarget === null || !rows[deleteTarget]) return ''
          const row = rows[deleteTarget]
          const pk = pkCols.map((c) => `${c.name}=${row[c.name]}`).join(', ')
          return (
            <span>
              将删除主键为 <span className="font-mono text-foreground">{pk || `第 ${deleteTarget + 1} 行`}</span> 的数据。
              {editsMap[deleteTarget] ? ' 该行未提交的修改也会一并放弃。' : ''}
              删除操作会先暂存，点击“提交修改”后才会真正执行。
            </span>
          )
        })()}
        confirmText="加入待删除"
        destructive
        onConfirm={() => { if (deleteTarget !== null) queueDeleteRow(deleteTarget) }}
        testId="confirm-delete-row"
      />

      {/* confirm: batch delete */}
      <Confirm
        open={batchDeleteOpen}
        onOpenChange={setBatchDeleteOpen}
        title={`确认删除所选的 ${selected.size} 行？`}
        description="所选行将全部标记为待删除，点击“提交修改”后才会真正执行（事务内全部成功或整体回滚）。"
        confirmText="全部加入待删除"
        destructive
        onConfirm={queueBatchDelete}
        testId="confirm-batch-delete"
      />

      {/* confirm: submit */}
      <Confirm
        open={submitOpen}
        onOpenChange={setSubmitOpen}
        title="确认提交修改？"
        description={
          <span>
            本次将提交 <span className="font-semibold text-foreground">{pendingCells}</span> 处单元格修改
            {pendingDeletes > 0 && <>、删除 <span className="font-semibold text-destructive">{pendingDeletes}</span> 行</>}。
            所有操作在同一事务内执行，任一失败则整体回滚，不会产生部分生效。
          </span>
        }
        confirmText={submitting ? '提交中…' : '确认提交'}
        onConfirm={doSubmit}
        testId="confirm-submit"
      />

      {/* confirm: pending guard */}
      <Confirm
        open={pendingAction !== null}
        onOpenChange={(v) => { if (!v) setPendingAction(null) }}
        title="放弃未提交的修改？"
        description={`当前有 ${pendingCells} 处修改、${pendingDeletes} 行删除尚未提交。继续操作将放弃这些暂存内容。`}
        confirmText="放弃并继续"
        destructive
        onConfirm={() => {
          const fn = pendingAction
          clearAll()
          setSelected(new Set())
          setPendingAction(null)
          if (fn) fn()
        }}
        testId="confirm-guard"
      />

      {/* full text viewer */}
      {fullText && (() => {
        // JSON 类字段放大查看时自动格式化，便于阅读长文本
        let pretty = fullText.text
        let isJson = false
        try {
          const parsed = JSON.parse(fullText.text)
          if (parsed && typeof parsed === 'object') {
            pretty = JSON.stringify(parsed, null, 2)
            isJson = true
          }
        } catch { /* 非 JSON 文本按原样展示 */ }
        return (
          <Dialog open={true} onOpenChange={(v) => { if (!v) setFullText(null) }}>
            <DialogContent className="max-w-2xl" data-testid="fulltext-dialog">
              <DialogHeader>
                <DialogTitle>{fullText.title} · 全文</DialogTitle>
                <DialogDescription>共 {fullText.text.length} 个字符{isJson ? '（已按 JSON 格式化）' : ''}</DialogDescription>
              </DialogHeader>
              <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-[var(--r-dialog-card)] border bg-muted/40 p-3 font-mono text-xs">{pretty}</pre>
            </DialogContent>
          </Dialog>
        )
      })()}

      {/* export dialog */}
      {exportOpen && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          dsId={dsId}
          schema={schema}
          table={table}
          filters={appliedFilters}
          sorts={sorts}
          canExport={canExport}
          filterChips={appliedFilters.map((f) => displayFilterChip(f, colByName[f.column]))}
        />
      )}
    </div>
  )
}
