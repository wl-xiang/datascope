import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { AuditLog } from '../../lib/types'
import {
  Alert, Badge, Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, Input, Label,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, Table, THead, TBody, TR, TH, TD, cn,
} from '../ui'
import { actionLabel, formatAuditTime } from '../../lib/format'
import { ChevronLeft, ChevronRight, RefreshCw, Search, RotateCcw } from 'lucide-react'

const ACTIONS = [
  'login', 'user.create', 'user.batch_import', 'user.update', 'user.reset_password', 'user.change_password',
  'datasource.create', 'datasource.update', 'datasource.delete', 'datasource.test',
  'datasource.labels_update', 'datasource.rule_add', 'datasource.rule_delete',
  'perm.update', 'data.update', 'data.delete', 'export',
]

const PAGE_SIZE = 50

interface Filters {
  user_id: string
  datasource_id: string
  action: string
  from: string
  to: string
}

const EMPTY_FILTERS: Filters = { user_id: '', datasource_id: '', action: '', from: '', to: '' }

function truncate(s: string, n: number): string {
  if (!s) return ''
  const r = Array.from(s)
  return r.length > n ? r.slice(0, n).join('') + '…' : s
}

export default function AuditPanel() {
  const usersQuery = useQuery({ queryKey: ['admin-users', ''], queryFn: () => api.listUsers() })
  const dsQuery = useQuery({ queryKey: ['admin-ds'], queryFn: () => api.adminListDS() })

  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS)
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<AuditLog | null>(null)

  const params: Record<string, string> = {
    user_id: applied.user_id, datasource_id: applied.datasource_id, action: applied.action,
    from: applied.from, to: applied.to, page: String(page), page_size: String(PAGE_SIZE),
  }
  const auditQuery = useQuery({
    queryKey: ['audit', JSON.stringify(params)],
    queryFn: () => api.auditLogs(params),
  })
  const items: AuditLog[] = auditQuery.data?.items || []
  const total = auditQuery.data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  useEffect(() => {
    if (page > totalPages && totalPages >= 1) setPage(totalPages)
  }, [page, totalPages])

  function applyFilters(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (draft.from && draft.to && draft.from > draft.to) {
      // 简单前端提示：通过不提交并交由后端/日期顺序校验
      return
    }
    setPage(1)
    setApplied({ ...draft })
  }

  function resetFilters() {
    setDraft(EMPTY_FILTERS)
    setApplied(EMPTY_FILTERS)
    setPage(1)
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={applyFilters} className="glass grid grid-cols-1 gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-6" noValidate>
        <div className="flex flex-col gap-1">
          <Label>操作用户</Label>
          <Select value={draft.user_id || '__all__'} onValueChange={(v) => setDraft({ ...draft, user_id: v === '__all__' ? '' : v })}>
            <SelectTrigger className="h-8 text-xs" data-testid="audit-user"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">全部用户</SelectItem>
              {(usersQuery.data?.items || []).map((u) => (
                <SelectItem key={u.id} value={u.id}>{u.display_name || u.username}（{u.username}）</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label>数据源</Label>
          <Select value={draft.datasource_id || '__all__'} onValueChange={(v) => setDraft({ ...draft, datasource_id: v === '__all__' ? '' : v })}>
            <SelectTrigger className="h-8 text-xs" data-testid="audit-ds"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">全部数据源</SelectItem>
              {(dsQuery.data?.items || []).map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label>操作类型</Label>
          <Select value={draft.action || '__all__'} onValueChange={(v) => setDraft({ ...draft, action: v === '__all__' ? '' : v })}>
            <SelectTrigger className="h-8 text-xs" data-testid="audit-action"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">全部操作</SelectItem>
              {ACTIONS.map((a) => <SelectItem key={a} value={a}>{actionLabel(a)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="audit-from">开始日期</Label>
          <Input id="audit-from" type="date" className="h-8 text-xs" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} data-testid="audit-from" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="audit-to">结束日期</Label>
          <Input id="audit-to" type="date" className="h-8 text-xs" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} data-testid="audit-to" />
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit" size="sm" className="h-8 flex-1" data-testid="audit-search"><Search className="h-3.5 w-3.5" />查询</Button>
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={resetFilters} data-testid="audit-reset"><RotateCcw className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="outline" size="icon-sm" className="h-8 w-8" onClick={() => auditQuery.refetch()} aria-label="刷新审计日志"><RefreshCw className="h-3.5 w-3.5" /></Button>
        </div>
      </form>

      {auditQuery.isError && <Alert variant="destructive">加载审计日志失败：{(auditQuery.error as any)?.message || '未知错误'}</Alert>}

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span data-testid="audit-total">共 {total} 条审计记录</span>
        {auditQuery.isFetching && <span className="inline-flex items-center gap-1"><Spinner className="h-3 w-3" />加载中…</span>}
      </div>

      <div className="glass overflow-x-auto rounded-lg border">
        <Table data-testid="audit-table">
          <THead>
            <TR className="hover:bg-transparent">
              <TH className="min-w-[148px]">时间</TH>
              <TH>用户</TH>
              <TH>操作</TH>
              <TH>数据源</TH>
              <TH>对象</TH>
              <TH className="min-w-[160px]">变更内容</TH>
              <TH>状态</TH>
              <TH className="min-w-[180px]">信息</TH>
            </TR>
          </THead>
          <TBody>
            {auditQuery.isLoading && (
              <TR><TD colSpan={8} className="py-8 text-center"><Spinner className="mx-auto" /></TD></TR>
            )}
            {!auditQuery.isLoading && items.length === 0 && (
              <TR><TD colSpan={8} className="py-10 text-center text-sm text-muted-foreground">没有符合条件的审计记录</TD></TR>
            )}
            {items.map((it) => (
              <TR key={it.id} className="cursor-pointer" onClick={() => setDetail(it)} data-testid={`audit-row-${it.id}`}>
                <TD className="whitespace-nowrap font-mono text-[11px] text-muted-foreground">{formatAuditTime(it.created_at)}</TD>
                <TD className="text-xs">{it.username || '—'}</TD>
                <TD>
                  <div className="text-xs font-medium">{actionLabel(it.action)}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{it.action}</div>
                </TD>
                <TD className="text-xs">{it.datasource || '—'}</TD>
                <TD className="text-xs">
                  {it.table_name ? (
                    <span className="font-mono">{it.schema_name ? it.schema_name + '.' : ''}{it.table_name}</span>
                  ) : '—'}
                  {it.row_key && <div className="max-w-[180px] truncate font-mono text-[10px] text-muted-foreground" title={it.row_key}>{it.row_key}</div>}
                  {it.column_name && <Badge variant="outline" className="mt-0.5 font-mono text-[10px]">{it.column_name}</Badge>}
                </TD>
                <TD className="text-xs">
                  {it.old_value || it.new_value ? (
                    <div className="max-w-[220px] space-y-0.5">
                      {it.old_value && <div className="truncate text-muted-foreground line-through" title={it.old_value}>{truncate(it.old_value, 40)}</div>}
                      {it.new_value && <div className="truncate" title={it.new_value}>{truncate(it.new_value, 40)}</div>}
                    </div>
                  ) : '—'}
                </TD>
                <TD>
                  {it.status === 'ok' ? <Badge variant="success">成功</Badge> : it.status === 'fail' ? <Badge variant="destructive">失败</Badge> : <Badge variant="secondary">{it.status || '—'}</Badge>}
                </TD>
                <TD className="text-xs">
                  <div className="max-w-[240px] truncate" title={it.message}>{it.message || '—'}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{it.ip}</div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      <div className="flex items-center justify-end gap-2 text-xs">
        <span className="text-muted-foreground" data-testid="audit-page-info">第 {page} / {totalPages} 页</span>
        <Button variant="outline" size="icon-sm" disabled={page <= 1 || auditQuery.isFetching} onClick={() => setPage(page - 1)} aria-label="上一页" data-testid="audit-prev">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon-sm" disabled={page >= totalPages || auditQuery.isFetching} onClick={() => setPage(page + 1)} aria-label="下一页" data-testid="audit-next">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <Dialog open={!!detail} onOpenChange={(v) => { if (!v) setDetail(null) }}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>审计记录详情 #{detail?.id}</DialogTitle>
            <DialogDescription>{detail ? `${actionLabel(detail.action)} · ${formatAuditTime(detail.created_at)}` : ''}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {([
                ['时间', formatAuditTime(detail.created_at)],
                ['操作用户', detail.username || '—'],
                ['操作类型', `${actionLabel(detail.action)}（${detail.action}）`],
                ['状态', detail.status === 'ok' ? '成功' : detail.status === 'fail' ? '失败' : detail.status],
                ['数据源', detail.datasource || '—'],
                ['模式 / 表', [detail.schema_name, detail.table_name].filter(Boolean).join('.') || '—'],
                ['行主键', detail.row_key || '—'],
                ['字段', detail.column_name || '—'],
                ['来源 IP', detail.ip || '—'],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="border-b border-dashed pb-2">
                  <div className="text-[11px] text-muted-foreground">{k}</div>
                  <div className="break-all text-xs font-medium">{v}</div>
                </div>
              ))}
              <div className="sm:col-span-2">
                <div className="mb-1 text-[11px] text-muted-foreground">原值</div>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-[var(--r-dialog-ctrl)] bg-muted/60 p-2 font-mono text-[11px]">{detail.old_value || '（空）'}</pre>
              </div>
              <div className="sm:col-span-2">
                <div className="mb-1 text-[11px] text-muted-foreground">新值</div>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-[var(--r-dialog-ctrl)] bg-muted/60 p-2 font-mono text-[11px]">{detail.new_value || '（空）'}</pre>
              </div>
              <div className="sm:col-span-2">
                <div className="mb-1 text-[11px] text-muted-foreground">详细描述</div>
                <div className="whitespace-pre-wrap break-all rounded-[var(--r-dialog-ctrl)] bg-muted/60 p-2 text-xs">{detail.message || '（无）'}</div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
