import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Connection, SchemaInfo, SidebarState, TableInfo } from '../lib/types'
import { Input, Spinner, cn, Badge } from './ui'
import { ChevronDown, ChevronRight, Database, FolderOpen, Search, Table2, Eye, Lock, RefreshCw } from 'lucide-react'

export interface CurrentTable {
  dsId: string
  schema: string
  table: string
}

function TableList({
  dsId, schema, state, onChange, current, onSelectTable,
}: {
  dsId: string
  schema: string
  state: SidebarState
  onChange: (updater: (s: SidebarState) => SidebarState) => void
  current: CurrentTable | null
  onSelectTable: (dsId: string, schema: string, table: string) => void
}) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const tm = window.setTimeout(() => setDebounced(search.trim()), 250)
    return () => window.clearTimeout(tm)
  }, [search])
  const tablesQuery = useQuery({
    queryKey: ['tables', dsId, schema, debounced],
    queryFn: () => api.tables(dsId, schema, debounced || undefined),
  })
  const items: TableInfo[] = tablesQuery.data?.items || []

  return (
    <div className="ml-4 mt-1 flex flex-col gap-1 border-l pl-2">
      <div className="relative mb-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="h-7 pl-7 text-xs"
          placeholder="搜索数据表…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid={`table-search-${schema}`}
        />
      </div>
      {tablesQuery.isLoading && (
        <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />加载中…</div>
      )}
      {tablesQuery.isError && (
        <div className="px-2 py-1.5 text-xs text-destructive">加载失败：{(tablesQuery.error as any)?.message || '未知错误'}</div>
      )}
      {!tablesQuery.isLoading && !tablesQuery.isError && items.length === 0 && (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">{debounced ? '没有匹配的数据表' : '该模式下暂无数据表'}</div>
      )}
      {items.map((t) => {
        const active = current && current.dsId === dsId && current.schema === schema && current.table === t.name
        return (
          <button
            key={t.name}
            type="button"
            onClick={() => onSelectTable(dsId, schema, t.name)}
            title={`${t.name}${t.comment ? ' · ' + t.comment : ''}`}
            data-testid={`table-item-${t.name}`}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
              active ? 'bg-primary/12 font-medium text-primary' : 'text-foreground/85 hover:bg-accent',
            )}
          >
            <Table2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <span className="truncate flex-1">{t.display_name || t.label || t.name}</span>
            {t.display_name && t.display_name !== t.name && (
              <span className="max-w-[80px] truncate font-mono text-[10px] text-muted-foreground">{t.name}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function ConnectionNode({
  ds, state, onChange, current, onSelectTable,
}: {
  ds: Connection
  state: SidebarState
  onChange: (updater: (s: SidebarState) => SidebarState) => void
  current: CurrentTable | null
  onSelectTable: (dsId: string, schema: string, table: string) => void
}) {
  const expanded = state.expanded_connections.indexOf(ds.id) >= 0
  const schemasQuery = useQuery({
    queryKey: ['schemas', ds.id],
    queryFn: () => api.schemas(ds.id),
    enabled: expanded,
  })
  const expandedSchemas = state.expanded_schemas[ds.id] || []

  function toggleConn() {
    onChange((s) => {
      const wasExpanded = s.expanded_connections.indexOf(ds.id) >= 0
      const next = wasExpanded ? s.expanded_connections.filter((x) => x !== ds.id) : [...s.expanded_connections, ds.id]
      return { ...s, current_ds: ds.id, expanded_connections: next }
    })
  }

  function toggleSchema(schemaName: string) {
    onChange((s) => {
      const cur = s.expanded_schemas[ds.id] || []
      const next = cur.indexOf(schemaName) >= 0 ? cur.filter((x) => x !== schemaName) : [...cur, schemaName]
      return { ...s, expanded_schemas: { ...s.expanded_schemas, [ds.id]: next } }
    })
  }

  return (
    <div className="mb-1" data-testid={`conn-block-${ds.name}`}>
      <button
        type="button"
        onClick={toggleConn}
        data-testid={`conn-item-${ds.name}`}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-accent',
          state.current_ds === ds.id ? 'bg-accent/60' : '',
        )}
      >
        {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <Database className="h-4 w-4 shrink-0 text-primary" />
        <span className="flex-1 truncate font-medium">{ds.name}</span>
        {ds.permission === 'write' && !ds.read_only ? (
          <Badge variant="success" className="px-1.5 py-0 text-[10px]">读写</Badge>
        ) : (
          <Badge variant="muted" className="px-1.5 py-0 text-[10px]">只读</Badge>
        )}
        <span className="text-[10px] text-muted-foreground">{ds.table_count}</span>
      </button>

      {expanded && (
        <div className="ml-3 mt-1 flex flex-col gap-0.5 border-l pl-2">
          {schemasQuery.isLoading && (
            <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />加载模式…</div>
          )}
          {schemasQuery.isError && (
            <div className="px-2 py-1.5 text-xs text-destructive">加载失败：{(schemasQuery.error as any)?.message || '未知错误'}</div>
          )}
          {(schemasQuery.data?.items || []).map((sc: SchemaInfo) => {
            const scExpanded = expandedSchemas.indexOf(sc.name) >= 0
            return (
              <div key={sc.name}>
                <button
                  type="button"
                  onClick={() => toggleSchema(sc.name)}
                  data-testid={`schema-item-${sc.name}`}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                >
                  {scExpanded ? <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />}
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span className="truncate flex-1">{sc.display_name || sc.name}</span>
                  {sc.display_name && sc.display_name !== sc.name && (
                    <span className="max-w-[70px] truncate font-mono text-[10px] text-muted-foreground">{sc.name}</span>
                  )}
                </button>
                {scExpanded && (
                  <TableList dsId={ds.id} schema={sc.name} state={state} onChange={onChange} current={current} onSelectTable={onSelectTable} />
                )}
              </div>
            )
          })}
          {!schemasQuery.isLoading && !schemasQuery.isError && (schemasQuery.data?.items || []).length === 0 && (
            <div className="px-2 py-1.5 text-xs text-muted-foreground">没有可见的模式</div>
          )}
        </div>
      )}
    </div>
  )
}

export default function Sidebar({
  datasources, dsLoading, dsError, onRefreshDs, state, onChange, current, onSelectTable, collapsed, onToggleCollapsed,
}: {
  datasources: Connection[]
  dsLoading: boolean
  dsError: any
  onRefreshDs: () => void
  state: SidebarState
  onChange: (updater: (s: SidebarState) => SidebarState) => void
  current: CurrentTable | null
  onSelectTable: (dsId: string, schema: string, table: string) => void
  collapsed: boolean
  onToggleCollapsed: () => void
}) {
  if (collapsed) {
    return (
      <aside className="hidden md:flex w-12 shrink-0 flex-col items-center gap-2 border-r bg-card/45 py-3">
        <button type="button" onClick={onToggleCollapsed} className="rounded-md p-2 hover:bg-accent" title="展开侧边栏" aria-label="展开侧边栏">
          <Database className="h-4 w-4 text-primary" />
        </button>
      </aside>
    )
  }
  return (
    <aside className="flex w-[288px] shrink-0 flex-col border-r bg-card/45 ds-sidebar" data-testid="sidebar">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <span className="text-xs font-semibold tracking-wide text-muted-foreground">数据连接</span>
        <button
          type="button"
          onClick={onRefreshDs}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="刷新连接列表"
          aria-label="刷新连接列表"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-4 ds-scroll">
        {dsLoading && (
          <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Spinner className="h-3.5 w-3.5" />加载数据源…</div>
        )}
        {dsError && (
          <div className="px-2 py-3 text-xs text-destructive">加载失败：{dsError?.message || '未知错误'}</div>
        )}
        {!dsLoading && !dsError && datasources.length === 0 && (
          <div className="rounded-lg border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">
            <Lock className="mx-auto mb-1.5 h-4 w-4 opacity-60" />
            暂无可访问的数据源
            <div className="mt-1">请联系管理员分配权限</div>
          </div>
        )}
        {datasources.map((ds) => (
          <ConnectionNode key={ds.id} ds={ds} state={state} onChange={onChange} current={current} onSelectTable={onSelectTable} />
        ))}
      </div>
      <div className="flex items-center justify-between border-t px-3 py-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><Eye className="h-3 w-3" />共 {datasources.length} 个连接</span>
        <button type="button" onClick={onToggleCollapsed} className="rounded px-1.5 py-0.5 hover:bg-accent">收起侧栏</button>
      </div>
    </aside>
  )
}
