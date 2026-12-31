import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Connection, SchemaInfo, SidebarState, TableInfo } from '../lib/types'
import { Input, Spinner, cn, Badge } from './ui'
import { ChevronDown, ChevronRight, Database, FolderOpen, Search, Table2, Eye, Lock, RefreshCw, X } from 'lucide-react'

export interface CurrentTable {
  dsId: string
  schema: string
  table: string
}

export interface TableSearchHit {
  ds_id: string
  ds_name: string
  schema: string
  schema_display_name: string
  name: string
  display_name: string
}

function TableList({
  dsId, schema, current, onSelectTable,
}: {
  dsId: string
  schema: string
  current: CurrentTable | null
  onSelectTable: (dsId: string, schema: string, table: string) => void
}) {
  const tablesQuery = useQuery({
    queryKey: ['tables', dsId, schema],
    queryFn: () => api.tables(dsId, schema),
  })
  const items: TableInfo[] = tablesQuery.data?.items || []

  return (
    <div className="ml-4 mt-1 flex flex-col gap-1 border-l pl-2">
      {tablesQuery.isLoading && (
        <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />加载中…</div>
      )}
      {tablesQuery.isError && (
        <div className="px-2 py-1.5 text-xs text-destructive">加载失败：{(tablesQuery.error as any)?.message || '未知错误'}</div>
      )}
      {!tablesQuery.isLoading && !tablesQuery.isError && items.length === 0 && (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">该模式下暂无数据表</div>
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
          'flex w-full items-center gap-1.5 rounded-[var(--r-shell-item)] px-2 py-2 text-left text-sm transition-colors hover:bg-accent',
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
            <div className="px-2 py-1.5 text-xs text-destructive">加载失败：{schemasQuery.error?.message || '未知错误'}</div>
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
                  {scExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span className="truncate flex-1">{sc.display_name || sc.name}</span>
                  {sc.display_name && sc.display_name !== sc.name && (
                    <span className="max-w-[70px] truncate font-mono text-[10px] text-muted-foreground">{sc.name}</span>
                  )}
                </button>
                {scExpanded && (
                  <TableList dsId={ds.id} schema={sc.name} current={current} onSelectTable={onSelectTable} />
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
  datasources, dsLoading, dsError, onRefreshDs, state, onChange, current, onSelectTable, collapsed,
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
  onToggleCollapsed?: () => void
}) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const tm = window.setTimeout(() => setDebounced(search.trim()), 250)
    return () => window.clearTimeout(tm)
  }, [search])

  const searchQuery = useQuery({
    queryKey: ['table-search', debounced],
    queryFn: () => api.searchTables(debounced),
    enabled: debounced !== '',
    staleTime: 30000,
    retry: false,
  })
  const hits: TableSearchHit[] = searchQuery.data?.items || []
  const searching = debounced !== ''

  // 选中搜索结果时同步展开对应连接与模式，保证树形结构可见当前表
  function openHit(hit: TableSearchHit) {
    onChange((s) => {
      const conns = s.expanded_connections.indexOf(hit.ds_id) >= 0
        ? s.expanded_connections
        : [...s.expanded_connections, hit.ds_id]
      const schemas = s.expanded_schemas[hit.ds_id] || []
      const schemaList = schemas.indexOf(hit.schema) >= 0 ? schemas : [...schemas, hit.schema]
      return {
        ...s,
        current_ds: hit.ds_id,
        expanded_connections: conns,
        expanded_schemas: { ...s.expanded_schemas, [hit.ds_id]: schemaList },
        current_tables: { ...s.current_tables, [hit.ds_id]: { schema: hit.schema, table: hit.name } },
      }
    })
    onSelectTable(hit.ds_id, hit.schema, hit.name)
  }

  if (collapsed) return null
  return (
    <aside className="ds-topbar flex w-[288px] shrink-0 flex-col overflow-hidden rounded-[var(--r-shell)] border shadow-sm ds-sidebar" data-testid="sidebar">
      {/* 侧边栏顶部的唯一搜索框：跨全部数据连接搜索数据表 */}
      <div className="border-b px-3 pb-2.5 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-7 pr-7 text-xs"
            placeholder="搜索数据表…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearch('') }}
            data-testid="sidebar-table-search"
          />
          {search && (
            <button
              type="button"
              className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="清空搜索"
              aria-label="清空搜索"
              onClick={() => setSearch('')}
              data-testid="sidebar-search-clear"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between px-3 pb-2 pt-2.5">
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
        {searching ? (
          <div className="flex flex-col gap-1" data-testid="sidebar-search-results">
            {searchQuery.isLoading && (
              <div className="flex items-center gap-1.5 px-2 py-2 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />搜索中…</div>
            )}
            {searchQuery.isError && (
              <div className="px-2 py-2 text-xs text-destructive">搜索失败：{(searchQuery.error as any)?.message || '未知错误'}</div>
            )}
            {!searchQuery.isLoading && !searchQuery.isError && hits.length === 0 && (
              <div className="px-2 py-3 text-xs text-muted-foreground">没有匹配的数据表</div>
            )}
            {hits.map((hit) => (
              <button
                key={hit.ds_id + '|' + hit.schema + '|' + hit.name}
                type="button"
                onClick={() => openHit(hit)}
                title={`${hit.ds_name} · ${hit.schema}.${hit.name}`}
                data-testid={`search-result-${hit.name}`}
                className="flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
              >
                <span className="flex items-center gap-1.5">
                  <Table2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  <span className="truncate flex-1 font-medium">{hit.display_name || hit.name}</span>
                </span>
                <span className="truncate pl-5 text-[10px] text-muted-foreground">{hit.ds_name} · {hit.schema_display_name || hit.schema}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {dsLoading && (
              <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Spinner className="h-3 w-3" />加载数据源…</div>
            )}
            {dsError && (
              <div className="px-2 py-3 text-xs text-destructive">加载失败：{dsError?.message || '未知错误'}</div>
            )}
            {!dsLoading && !dsError && datasources.length === 0 && (
              <div className="rounded-[var(--r-shell-item)] border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">
                <Lock className="mx-auto mb-1.5 h-4 w-4 opacity-60" />
                暂无可访问的数据源
                <div className="mt-1">请联系管理员分配权限</div>
              </div>
            )}
            {datasources.map((ds) => (
              <ConnectionNode key={ds.id} ds={ds} state={state} onChange={onChange} current={current} onSelectTable={onSelectTable} />
            ))}
          </>
        )}
      </div>
      <div className="flex items-center justify-between border-t px-3 py-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><Eye className="h-3 w-3" />共 {datasources.length} 个连接</span>
        <span className="text-[10px] text-muted-foreground/80">顶栏左上角切换显示</span>
      </div>
    </aside>
  )
}
