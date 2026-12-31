import { registerOpenPopup } from '../../lib/escapeManager'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { PermScope, PermScopeInput, PermGrantGroup, ScopeType } from '../../lib/types'
import {
  Alert, Badge, Button, Checkbox, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, cn,
} from '../ui'
import { toastSuccess, toastError } from '../toast'
import ColumnPickerDialog from './ColumnPickerDialog'
import PermsOverview from './PermsOverview'
import { Save, ShieldCheck, Info, Plus, Trash2, Table2, Layers, Database, UserCheck, Columns3, ChevronDown, X } from 'lucide-react'

interface DraftScope {
  _k: string
  scope_type: ScopeType
  schema_name: string
  table_name: string
  /** scope_type='columns' 时生效：该表允许访问的字段名列表 */
  columns: string[]
  permission: 'read' | 'write'
  can_export: boolean
}

let seq = 0
function nextKey(): string {
  seq += 1
  return 'r' + seq + '_' + Math.random().toString(36).slice(2, 7)
}

function groupKey(uid: string, did: string): string {
  return uid + '|' + did
}

function toDraft(s: PermScope): DraftScope {
  return {
    _k: nextKey(),
    scope_type: (s.scope_type === 'schema' || s.scope_type === 'table' || s.scope_type === 'columns' ? s.scope_type : 'connection') as ScopeType,
    schema_name: s.schema_name || '',
    table_name: s.table_name || '',
    columns: Array.isArray(s.columns) ? s.columns.slice() : [],
    permission: s.permission === 'write' ? 'write' : 'read',
    can_export: !!s.can_export,
  }
}

function normScopeItems(list: DraftScope[] | undefined): string[] {
  if (!list) return []
  return list
    .map((s) => {
      const st: ScopeType = s.scope_type
      const sc = st === 'connection' ? '' : s.schema_name.trim()
      const tb = st === 'table' || st === 'columns' ? s.table_name.trim() : ''
      const perm = s.permission === 'write' ? 'write' : 'read'
      const cols = st === 'columns' ? (s.columns || []).slice().sort().join(',') : ''
      return `${st}|${sc}|${tb}|${perm}|${s.can_export ? '1' : '0'}|${cols}`
    })
    .sort()
}

function groupsEqual(a: DraftScope[] | undefined, b: DraftScope[] | undefined): boolean {
  const sa = normScopeItems(a)
  const sb = normScopeItems(b)
  if (sa.length !== sb.length) return false
  for (let i = 0; i < sa.length; i++) {
    if (sa[i] !== sb[i]) return false
  }
  return true
}

function scopeText(s: DraftScope | PermScope): string {
  const perm = (s.permission === 'write' ? '读写' : '只读') + (s.can_export ? '·可导出' : '')
  if (s.scope_type === 'schema') return `模式级：${s.schema_name}（${perm}）`
  if (s.scope_type === 'table') return `表级：${s.schema_name}.${s.table_name}（${perm}）`
  if (s.scope_type === 'columns') {
    const cols = (s.columns || []).join('、')
    return `列级：${s.schema_name}.${s.table_name}（字段：${cols || '未配置'}）（${perm}）`
  }
  return `数据源级：整个连接（${perm}）`
}

function validateScopes(list: DraftScope[]): string | null {
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    if (s.scope_type === 'schema') {
      const sc = s.schema_name.trim()
      if (!sc || sc.length > 128) return `第 ${i + 1} 条规则：按 Schema 授权时模式名称不能为空且不超过 128 字符`
    } else if (s.scope_type === 'table') {
      const sc = s.schema_name.trim()
      const tb = s.table_name.trim()
      if (!sc || !tb || sc.length > 128 || tb.length > 128) return `第 ${i + 1} 条规则：按数据表授权时 Schema 与表名不能为空且不超过 128 字符`
    } else if (s.scope_type === 'columns') {
      const sc = s.schema_name.trim()
      const tb = s.table_name.trim()
      if (!sc || !tb || sc.length > 128 || tb.length > 128) return `第 ${i + 1} 条规则：按字段授权时 Schema 与表名不能为空且不超过 128 字符`
      if (!s.columns || s.columns.length === 0) return `第 ${i + 1} 条规则：按字段授权时至少需要勾选一个字段`
    }
  }
  return null
}

/* Lightweight searchable input: no hundreds of Radix items mounted, works great in Chrome 84. */
function SuggestInput({
  value, onChange, suggestions, placeholder, testId, invalid, loading,
}: {
  value: string
  onChange: (v: string) => void
  suggestions: string[]
  placeholder: string
  testId: string
  invalid?: boolean
  loading?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const uidRef = useRef<string>('')
  if (!uidRef.current) uidRef.current = 'sg-' + Math.random().toString(36).slice(2, 10)
  useEffect(() => {
    if (!open) return
    return registerOpenPopup('suggest:' + uidRef.current, () => setOpen(false))
  }, [open])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase()
    const out: string[] = []
    for (let i = 0; i < suggestions.length; i++) {
      const item = suggestions[i]
      if (!q || item.toLowerCase().indexOf(q) >= 0) out.push(item)
      if (out.length >= 60) break
    }
    return out
  }, [value, suggestions])

  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      <Input
        className={cn('h-8 pr-7 text-xs font-mono', invalid && 'border-destructive focus:ring-destructive')}
        value={value}
        placeholder={placeholder}
        title={value ? `${value}（可直接输入精确名称，或从下方候选中选择）` : placeholder}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange(e.target.value); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (filtered.length > 0 && filtered.indexOf(value.trim()) < 0) onChange(filtered[0])
            setOpen(false)
          }
        }}
        data-testid={testId}
      />
      {/* 右侧箭头：提示这是可展开候选列表的下拉输入框 */}
      <button
        type="button"
        tabIndex={-1}
        className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        title={open ? '收起候选列表' : '展开候选列表'}
        aria-label={open ? '收起候选列表' : '展开候选列表'}
        data-testid={`${testId}-toggle`}
        onMouseDown={(e) => { e.preventDefault(); setOpen(!open) }}
      >
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (suggestions.length > 0 || loading) && (
        <div
          className="absolute left-0 right-0 top-full z-[60] mt-1 max-h-52 min-w-[180px] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          data-popup-suggest="true"
          data-testid={`${testId}-suggestions`}
        >
          {loading && <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground"><Spinner className="h-3 w-3" />正在加载候选…</div>}
          {!loading && filtered.length === 0 && (
            <div className="px-2 py-1.5 text-[11px] text-muted-foreground">无匹配候选，将按当前输入的精确名称保存</div>
          )}
          {filtered.map((item) => (
            <button
              key={item}
              type="button"
              title={item}
              onMouseDown={(e) => { e.preventDefault(); onChange(item); setOpen(false) }}
              className="block w-full truncate rounded-[var(--r-menu-item)] px-2 py-1.5 text-left font-mono text-xs hover:bg-accent"
            >
              {item}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ScopeRowEditor({
  dsId, dsReadOnly, dsName, idx, row, onChange, onRemove,
}: {
  dsId: string
  dsReadOnly: boolean
  dsName: string
  idx: number
  row: DraftScope
  onChange: (patch: Partial<DraftScope>) => void
  onRemove: () => void
}) {
  const needSchema = row.scope_type !== 'connection'
  const needTable = row.scope_type === 'table' || row.scope_type === 'columns'
  const [pickerOpen, setPickerOpen] = useState(false)

  const schemasQuery = useQuery({
    queryKey: ['perm-admin-schemas', dsId],
    queryFn: () => api.schemas(dsId),
    enabled: needSchema,
    staleTime: 60000,
    retry: false,
  })
  const schemaNames = useMemo(() => (schemasQuery.data?.items || []).map((s) => s.name), [schemasQuery.data])

  const tablesQuery = useQuery({
    queryKey: ['perm-admin-tables', dsId, row.schema_name],
    queryFn: () => api.tables(dsId, row.schema_name),
    enabled: needTable && !!row.schema_name.trim(),
    staleTime: 60000,
    retry: false,
  })
  const tableNames = useMemo(() => (tablesQuery.data?.items || []).map((t) => t.name), [tablesQuery.data])

  const scInvalid = row.scope_type !== 'connection' && !row.schema_name.trim()
  const tbInvalid = row.scope_type === 'table' && !row.table_name.trim()

  return (
    <div className="rounded-[var(--r-dialog-ctrl)] border bg-muted/20 p-2.5" data-testid={`perm-rule-row-${dsName}-${idx}`}>
      <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
        <Select
          value={row.scope_type}
          onValueChange={(v) => {
            const st = v as ScopeType
            onChange({
              scope_type: st,
              schema_name: st === 'connection' ? '' : row.schema_name,
              table_name: st === 'table' || st === 'columns' ? row.table_name : '',
              columns: st === 'columns' ? row.columns : [],
            })
          }}
        >
          <SelectTrigger className="h-8 w-[176px] shrink-0 text-xs" data-testid={`perm-scope-type-${dsName}-${idx}`} title="选择授权粒度：数据源级 / 模式级 / 表级 / 列级">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="connection">数据源级：整个数据源连接</SelectItem>
            <SelectItem value="schema">模式级：整个 Schema / Database</SelectItem>
            <SelectItem value="table">表级：指定单张数据表</SelectItem>
            <SelectItem value="columns">列级：指定数据表的指定字段</SelectItem>
          </SelectContent>
        </Select>

        {row.scope_type === 'connection' && (
          <div className="min-w-[200px] flex-1 text-xs text-muted-foreground">该连接下的全部模式与数据表（不含权限外元数据）</div>
        )}

        {needSchema && (
          <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <SuggestInput
              value={row.schema_name}
              onChange={(v) => onChange({ schema_name: v })}
              suggestions={schemaNames}
              placeholder="输入或选择 Schema / 模式名（如 public）"
              testId={`perm-schema-${dsName}-${idx}`}
              invalid={scInvalid}
              loading={schemasQuery.isLoading}
            />
          </div>
        )}

        {needTable && (
          <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
            <Table2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <SuggestInput
              value={row.table_name}
              onChange={(v) => onChange({ table_name: v })}
              suggestions={tableNames}
              placeholder={row.schema_name.trim() ? '输入或选择表名' : '请先填写 Schema'}
              testId={`perm-table-${dsName}-${idx}`}
              invalid={tbInvalid}
              loading={tablesQuery.isLoading}
            />
            {row.scope_type === 'columns' && (
              <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 gap-1 text-xs" onClick={() => setPickerOpen(true)} data-testid={`perm-columns-btn-${dsName}-${idx}`}>
                <Columns3 className="h-3.5 w-3.5" />配置字段{row.columns.length > 0 ? `（${row.columns.length}）` : ''}
              </Button>
            )}
          </div>
        )}

        <Select value={row.permission} onValueChange={(v) => onChange({ permission: v === 'write' ? 'write' : 'read' })}>
          <SelectTrigger className="h-8 w-[132px] shrink-0 text-xs" data-testid={`perm-rule-perm-${dsName}-${idx}`} title="只读：仅浏览查询；读写：允许在线编辑（受数据源只读约束）">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="read">只读</SelectItem>
            <SelectItem value="write" disabled={dsReadOnly}>{dsReadOnly ? '读写（数据源只读）' : '读写'}</SelectItem>
          </SelectContent>
        </Select>

        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground select-none" title="是否允许将该规则可见的数据导出为 CSV">
          <Checkbox
            checked={row.can_export}
            onCheckedChange={(v) => onChange({ can_export: v === true })}
            data-testid={`perm-rule-export-${dsName}-${idx}`}
          />
          可导出
        </label>

        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={onRemove} title="删除该条规则" aria-label="删除该条规则" data-testid={`perm-rule-del-${dsName}-${idx}`}>
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </div>

      {(row.scope_type !== 'connection' && (schemasQuery.isError || tablesQuery.isError)) && (
        <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">远端候选列表暂时加载失败，可直接输入精确的 Schema / 表名保存。</div>
      )}
      {scInvalid && <div className="mt-1 text-[11px] text-destructive">请填写 Schema / 模式名称</div>}
      {tbInvalid && <div className="mt-1 text-[11px] text-destructive">请填写表名</div>}
      {row.scope_type === 'columns' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t pt-2" data-testid={`perm-columns-list-${dsName}-${idx}`}>
          <span className="text-[11px] text-muted-foreground">允许访问的字段：</span>
          {row.columns.length === 0 && <span className="text-[11px] text-destructive">尚未选择字段，请点击「配置字段」勾选</span>}
          {row.columns.map((c) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 font-mono text-[11px]">
              {c}
              <button type="button" className="rounded-full p-0.5 hover:bg-accent" aria-label={`移除字段 ${c}`} onClick={() => onChange({ columns: row.columns.filter((x) => x !== c) })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {row.scope_type === 'columns' && (
        <ColumnPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          dsId={dsId}
          schema={row.schema_name}
          table={row.table_name}
          value={row.columns}
          onConfirm={(cols) => onChange({ columns: cols })}
        />
      )}
    </div>
  )
}

function DsGrantCard({
  ds, scopes, onChange, onClearAll, onRemoveCard,
}: {
  ds: { id: string; name: string; driver: string; enabled: boolean; read_only: boolean }
  scopes: DraftScope[]
  onChange: (next: DraftScope[]) => void
  onClearAll: () => void
  onRemoveCard: () => void
}) {
  function addScope(st: ScopeType) {
    const firstRow = scopes.length > 0 ? scopes[0] : undefined
    const item: DraftScope = {
      _k: nextKey(),
      scope_type: st,
      schema_name: st === 'connection' ? '' : (firstRow && firstRow.schema_name ? firstRow.schema_name : ''),
      table_name: '',
      columns: [],
      permission: 'read',
      can_export: false,
    }
    onChange([...scopes, item])
  }

  return (
    <div className="glass rounded-[var(--r-card)] border p-4 shadow-sm" data-testid={`perm-ds-card-${ds.name}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Database className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">{ds.name}</span>
          <span className="font-mono text-[11px] text-muted-foreground">{ds.driver}</span>
          {ds.read_only && <Badge variant="muted" className="text-[10px]">只读库</Badge>}
          {!ds.enabled && <Badge variant="destructive" className="text-[10px]">已停用</Badge>}
          {scopes.length > 0 ? (
            <Badge variant="secondary" className="text-[10px]">{scopes.length} 条范围规则</Badge>
          ) : (
            <Badge variant="warning" className="text-[10px]">无有效规则 · 保存后将清除该源全部授权</Badge>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {scopes.length > 0 && (
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs text-destructive hover:text-destructive" onClick={onClearAll} data-testid={`perm-ds-clear-${ds.name}`}>
              清空该源规则
            </Button>
          )}
          {scopes.length === 0 && (
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" onClick={onRemoveCard} data-testid={`perm-ds-remove-${ds.name}`}>
              收起卡片
            </Button>
          )}
        </div>
      </div>

      {scopes.length === 0 ? (
        <div className="mb-3 rounded-[var(--r-dialog-card)] border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
          当前未配置任何授权规则。添加规则后点击「保存权限」生效；若保持为空并保存，将撤销该用户在该数据源的全部权限。
        </div>
      ) : (
        <div className="space-y-2">
          {scopes.map((s, idx) => (
            <ScopeRowEditor
              key={s._k}
              dsId={ds.id}
              dsReadOnly={ds.read_only}
              dsName={ds.name}
              idx={idx}
              row={s}
              onChange={(patch) => onChange(scopes.map((x, i) => (i === idx ? { ...x, ...patch } : x)))}
              onRemove={() => onChange(scopes.filter((_, i) => i !== idx))}
            />
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
        <span className="text-[11px] text-muted-foreground">添加规则粒度：</span>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => addScope('columns')} data-testid={`perm-add-columns-${ds.name}`}>
          <Columns3 className="h-3 w-3" />+ 指定字段（列级）
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => addScope('table')} data-testid={`perm-add-table-${ds.name}`}>
          <Table2 className="h-3 w-3" />+ 指定数据表（表级）
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => addScope('schema')} data-testid={`perm-add-schema-${ds.name}`}>
          <Layers className="h-3 w-3" />+ 整个 Schema（模式级）
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => addScope('connection')} data-testid={`perm-add-conn-${ds.name}`}>
          <Database className="h-3 w-3" />+ 整个连接（数据源级）
        </Button>
      </div>
    </div>
  )
}

export default function PermsPanel() {
  const qc = useQueryClient()
  const permsQuery = useQuery({ queryKey: ['perms'], queryFn: () => api.getPerms() })
  const users = permsQuery.data?.users || []
  const datasources = permsQuery.data?.datasources || []
  const serverScopes = permsQuery.data?.scopes || []

  const [orig, setOrig] = useState<Record<string, DraftScope[]>>({})
  const [draft, setDraft] = useState<Record<string, DraftScope[]>>({})
  const [selectedUserId, setSelectedUserId] = useState('')
  const [addDsId, setAddDsId] = useState('')
  const [saving, setSaving] = useState(false)
  const lastSyncedRef = useRef<string>('')

  function computeSigFromInputs(list: { user_id: string; datasource_id: string; scope_type: string; schema_name: string; table_name: string; permission: string; can_export: boolean; columns?: string[] }[]): string {
    const cols = (s: { columns?: string[] }) => (s.columns || []).slice().sort().join(',')
    return JSON.stringify(list.map((s) => `${s.user_id}|${s.datasource_id}|${s.scope_type}|${s.schema_name}|${s.table_name}|${s.permission}|${s.can_export}|${cols(s)}`).sort())
  }

  function buildFromServer(scopes: PermScope[]): Record<string, DraftScope[]> {
    const m: Record<string, DraftScope[]> = {}
    scopes.forEach((s) => {
      const k = groupKey(s.user_id, s.datasource_id)
      if (!m[k]) m[k] = []
      m[k].push(toDraft(s))
    })
    return m
  }

  useEffect(() => {
    if (!permsQuery.data) return
    const sig = computeSigFromInputs(serverScopes)
    if (lastSyncedRef.current === sig) return
    lastSyncedRef.current = sig
    const built = buildFromServer(serverScopes)
    setOrig(built)
    setDraft(built)
  }, [permsQuery.data, serverScopes])

  useEffect(() => {
    if (!selectedUserId && users.length > 0) setSelectedUserId(users[0].id)
  }, [users, selectedUserId])

  const dirtyKeys = useMemo(() => {
    const keys: string[] = []
    const all = new Set<string>([...Object.keys(orig), ...Object.keys(draft)])
    all.forEach((k) => {
      if (!groupsEqual(orig[k], draft[k])) keys.push(k)
    })
    return keys
  }, [orig, draft])

  const userKeys = useMemo(() => {
    if (!selectedUserId) return []
    return Object.keys(draft).filter((k) => k.indexOf(selectedUserId + '|') === 0 && Array.isArray(draft[k]))
  }, [draft, selectedUserId])

  const availableDsForAdd = useMemo(() => {
    const present = new Set<string>()
    userKeys.forEach((k) => { present.add(k.split('|')[1]) })
    return datasources.filter((d) => !present.has(d.id))
  }, [userKeys, datasources])

  useEffect(() => {
    if (availableDsForAdd.length === 0) {
      setAddDsId('')
    } else if (availableDsForAdd.filter((d) => d.id === addDsId).length === 0) {
      setAddDsId(availableDsForAdd[0].id)
    }
  }, [availableDsForAdd, addDsId])

  function setGroup(uid: string, did: string, next: DraftScope[]) {
    setDraft((prev) => ({ ...prev, [groupKey(uid, did)]: next }))
  }

  function addDatasourceToUser(did: string) {
    if (!selectedUserId || !did) return
    const ds = datasources.filter((d) => d.id === did)[0]
    if (!ds) return
    const k = groupKey(selectedUserId, did)
    if (draft[k]) return
    setDraft((prev) => ({
      ...prev,
      [k]: [{
        _k: nextKey(), scope_type: 'connection', schema_name: '', table_name: '', columns: [],
        permission: 'read', can_export: false,
      }],
    }))
  }

  function hideEmptyCard(k: string) {
    setDraft((prev) => {
      const next = { ...prev }
      if (!next[k] || next[k].length === 0) {
        if (orig[k] && orig[k].length > 0) {
          // Keep tracked in orig but no local diff after hiding if orig is also empty; never silently drop existing grants without clear.
          next[k] = []
          return next
        }
        delete next[k]
      }
      return next
    })
  }

  async function save() {
    if (dirtyKeys.length === 0) return
    for (const k of dirtyKeys) {
      const list = draft[k] || []
      const msg = validateScopes(list)
      if (msg) {
        const dsId = k.split('|')[1]
        const ds = datasources.filter((d) => d.id === dsId)[0]
        toastError(`${ds ? ds.name : ''}：${msg}`)
        return
      }
    }
    const grants: PermGrantGroup[] = dirtyKeys.map((k) => {
      const parts = k.split('|')
      const scopes: PermScopeInput[] = (draft[k] || []).map((s) => ({
        scope_type: s.scope_type,
        schema_name: s.scope_type === 'connection' ? '' : s.schema_name.trim(),
        table_name: s.scope_type === 'table' || s.scope_type === 'columns' ? s.table_name.trim() : '',
        columns: s.scope_type === 'columns' ? (s.columns || []).slice() : [],
        permission: s.permission,
        can_export: !!s.can_export,
      }))
      return { user_id: parts[0], datasource_id: parts[1], scopes }
    })

    setSaving(true)
    try {
      await api.putPerms({ grants })
      toastSuccess(`权限已保存（更新 ${grants.length} 个数据源授权）`)
      // Compute expected server scopes signature to avoid refetch overwriting post-save edits.
      const mergedServer: PermScope[] = serverScopes.filter((s) => grants.filter((g) => g.user_id === s.user_id && g.datasource_id === s.datasource_id).length === 0)
      const expectedDraft: Record<string, DraftScope[]> = { ...draft }
      grants.forEach((g) => {
        const k = groupKey(g.user_id, g.datasource_id)
        const list = draft[k] || []
        list.forEach((x) => {
          mergedServer.push({
            user_id: g.user_id, datasource_id: g.datasource_id, scope_type: x.scope_type,
            schema_name: x.schema_name, table_name: x.table_name, columns: x.columns,
            permission: x.permission, can_export: x.can_export,
          })
        })
        if (list.length === 0) delete expectedDraft[k]
      })
      lastSyncedRef.current = computeSigFromInputs(mergedServer)
      setDraft(expectedDraft)
      const nextOrig: Record<string, DraftScope[]> = {}
      Object.keys(expectedDraft).forEach((k) => {
        if (expectedDraft[k].length > 0) nextOrig[k] = expectedDraft[k].map((x) => ({ ...x }))
      })
      setOrig(nextOrig)
      qc.invalidateQueries({ queryKey: ['perms'] })
      qc.invalidateQueries({ queryKey: ['datasources'] })
      qc.invalidateQueries({ queryKey: ['schemas'] })
      qc.invalidateQueries({ queryKey: ['tables'] })
    } catch (err: any) {
      toastError(err?.message || '保存权限失败')
    } finally {
      setSaving(false)
    }
  }

  function reset() {
    setDraft({ ...orig })
  }

  const selectedUser = users.filter((u) => u.id === selectedUserId)[0]
  const dirtyUserSet = new Set<string>()
  dirtyKeys.forEach((k) => dirtyUserSet.add(k.split('|')[0]))

  return (
    <div className="flex flex-col gap-4" data-testid="perms-panel">
      <Alert>
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div className="text-xs leading-relaxed">
            <div className="font-medium text-foreground">支持四级授权粒度：数据源级（整个连接）｜ 模式级（整个 Schema / Database）｜ 表级（指定单张数据表）｜ 列级（指定数据表的指定字段）</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
              <li>仅授予某张表或某个 Schema 时，用户侧栏与接口<b>只展示授权范围内的 Schema 和表</b>；未授权的连接、Schema、表均不可见且接口返回 404（不暴露其是否存在）。</li>
              <li>使用<b>列级（指定字段）</b>粒度时，该表仅开放勾选的字段：未勾选字段不出现在列表、筛选、排序、导出与接口返回中；若同一张表另有整表授权，则按整表可见处理。</li>
              <li>同一用户的多条规则若同时命中同一张表，权限取<b>并集</b>（任一规则允许读写则可读写、任一允许导出则可导出）；数据源本身的“只读”设置与“敏感列掩码”规则始终全局强制。</li>
              <li>管理员隐含拥有全部权限无需配置；「可导出」独立控制 CSV 导出；保存时仅原子更新有变更的数据源授权组。</li>
            </ul>
          </div>
        </div>
      </Alert>

      {permsQuery.isError && <Alert variant="destructive">加载权限数据失败：{(permsQuery.error as any)?.message || '未知错误'}</Alert>}

      {/* 全部普通用户授权概览：置顶展示，可折叠、可查看更多 */}
      {!permsQuery.isLoading && !permsQuery.isError && users.length > 0 && datasources.length > 0 && (
        <PermsOverview
          users={users}
          datasources={datasources}
          draft={draft}
          selectedUserId={selectedUserId}
          dirtyUserSet={dirtyUserSet}
          onSelectUser={(id) => setSelectedUserId(id)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4 text-primary" />配置用户</span>
          <Select value={selectedUserId || '__none__'} onValueChange={(v) => { if (v !== '__none__') setSelectedUserId(v) }} disabled={users.length === 0}>
            <SelectTrigger className="h-9 w-[240px] text-xs" data-testid="perm-user-select" title="选择要配置权限的普通用户">
              <SelectValue placeholder="选择普通用户" />
            </SelectTrigger>
            <SelectContent>
              {users.length === 0 && <SelectItem value="__none__" disabled>暂无普通用户</SelectItem>}
              {users.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {(u.display_name || u.username) + '（@' + u.username + '）'}{!u.enabled ? ' · 已禁用' : ''}{dirtyUserSet.has(u.id) ? ' ●' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectedUser && (
            <span className="text-xs text-muted-foreground">
              已授权 {userKeys.filter((k) => (draft[k] || []).length > 0).length} 个数据源
            </span>
          )}
          {dirtyKeys.length > 0 && <Badge variant="warning">待保存变更 {dirtyKeys.length} 个授权组</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={reset} disabled={dirtyKeys.length === 0 || saving} data-testid="perms-reset">撤销未保存变更</Button>
          <Button size="sm" onClick={save} disabled={dirtyKeys.length === 0 || saving} data-testid="perms-save">
            {saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />}保存权限
          </Button>
        </div>
      </div>

      {permsQuery.isLoading && <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground"><Spinner />加载授权规则…</div>}

      {!permsQuery.isLoading && !permsQuery.isError && (users.length === 0 || datasources.length === 0) && (
        <div className="glass rounded-xl border p-10 text-center text-sm text-muted-foreground">
          {users.length === 0 ? '暂无普通用户，请先在“用户管理”中创建普通用户。' : '暂无数据源，请先在“数据源管理”中创建数据源。'}
        </div>
      )}

      {!permsQuery.isLoading && !permsQuery.isError && selectedUser && datasources.length > 0 && (
        <div className="glass rounded-[var(--r-card)] border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <UserCheck className="h-3.5 w-3.5 text-primary" />
              为「{selectedUser.display_name || selectedUser.username}（@{selectedUser.username}）」添加数据源授权：
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={addDsId || '__none__'} onValueChange={(v) => { if (v !== '__none__') setAddDsId(v) }} disabled={availableDsForAdd.length === 0}>
                <SelectTrigger className="h-8 w-[240px] text-xs" data-testid="perm-add-ds-select" title="选择要授权给该用户的数据源">
                  <SelectValue placeholder={availableDsForAdd.length === 0 ? '所有数据源均已在下方列表' : '选择数据源'} />
                </SelectTrigger>
                <SelectContent>
                  {availableDsForAdd.length === 0 && <SelectItem value="__none__" disabled>所有数据源均已添加</SelectItem>}
                  {availableDsForAdd.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}（{d.driver}）{d.read_only ? ' · 只读' : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="outline" size="sm" className="h-8" disabled={!addDsId || availableDsForAdd.length === 0} onClick={() => addDatasourceToUser(addDsId)} data-testid="perm-add-ds-btn">
                <Plus className="h-3.5 w-3.5" />添加数据源
              </Button>
            </div>
          </div>
        </div>
      )}

      {!permsQuery.isLoading && !permsQuery.isError && selectedUser && datasources.length > 0 && (
        <div className="flex flex-col gap-3">
          {userKeys.length === 0 && (
            <div className="glass rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              该用户当前没有任何数据源授权。可在上方下拉框选择数据源点击「添加数据源」，然后按连接、Schema 或数据表粒度配置规则。
            </div>
          )}
          {userKeys.map((k) => {
            const did = k.split('|')[1]
            const ds = datasources.filter((d) => d.id === did)[0]
            if (!ds) return null
            return (
              <DsGrantCard
                key={k}
                ds={ds}
                scopes={draft[k] || []}
                onChange={(next) => setGroup(selectedUser.id, did, next)}
                onClearAll={() => setGroup(selectedUser.id, did, [])}
                onRemoveCard={() => hideEmptyCard(k)}
              />
            )
          })}
        </div>
      )}

    </div>
  )
}
