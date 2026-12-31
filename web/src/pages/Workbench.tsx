import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { Me, SidebarState, Connection } from '../lib/types'
import Sidebar, { CurrentTable } from '../components/Sidebar'
import TableView from '../components/TableView'
import ChangePasswordDialog from '../components/ChangePasswordDialog'
import SettingsDialog from '../components/SettingsDialog'
import { useTheme } from '../hooks/useTheme'
import {
  Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, Spinner, cn,
} from '../components/ui'
import { Compass, PanelLeft, Sun, Moon, Monitor, Shield, LogOut, KeyRound, Database, ChevronRight, Table2, MousePointerClick, Filter, PencilLine, Settings } from 'lucide-react'

function normalizeSidebar(s: any): SidebarState {
  return {
    current_ds: (s && s.current_ds) || '',
    collapsed: !!(s && s.collapsed),
    expanded_schemas: (s && s.expanded_schemas) || {},
    expanded_connections: s && Array.isArray(s.expanded_connections) ? s.expanded_connections : [],
    current_tables: (s && s.current_tables) || {},
    show_tables: s && s.show_tables !== undefined ? !!s.show_tables : true,
  }
}

export default function Workbench({
  me, onOpenAdmin, onLogout, onChangePassword,
}: {
  me: Me
  onOpenAdmin: () => void
  onLogout: () => void
  onChangePassword: () => void
}) {
  const [themeMode, setThemeMode, cycleTheme] = useTheme()
  const [pwOpen, setPwOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const dsQuery = useQuery({
    queryKey: ['datasources'],
    queryFn: () => api.listDatasources(),
  })
  const sidebarQuery = useQuery({
    queryKey: ['sidebar'],
    queryFn: () => api.getSidebar(),
  })

  const sidebarRef = useRef<SidebarState | null>(null)
  const [sidebar, setSidebarState] = useState<SidebarState | null>(null)
  const [sidebarReady, setSidebarReady] = useState(false)
  const initRef = useRef(false)
  const saveTimer = useRef<number | null>(null)

  useEffect(() => {
    if (initRef.current) return
    if (sidebarQuery.isSuccess) {
      initRef.current = true
      const st = normalizeSidebar(sidebarQuery.data)
      sidebarRef.current = st
      setSidebarState(st)
      setSidebarReady(true)
    } else if (sidebarQuery.isError) {
      initRef.current = true
      const st = normalizeSidebar(null)
      sidebarRef.current = st
      setSidebarState(st)
      setSidebarReady(true)
    }
  }, [sidebarQuery.isSuccess, sidebarQuery.isError, sidebarQuery.data])

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    }
  }, [])

  const saveSidebar = useCallback((next: SidebarState) => {
    sidebarRef.current = next
    setSidebarState(next)
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      api.putSidebar(next).catch(() => {
        // 忽略侧栏状态保存失败，不打断浏览
      })
    }, 450)
  }, [])

  const updateSidebar = useCallback(
    (updater: (s: SidebarState) => SidebarState) => {
      const cur = sidebarRef.current
      if (!cur) return
      saveSidebar(updater(cur))
    },
    [saveSidebar],
  )

  const datasources: Connection[] = dsQuery.data?.items || []

  let current: CurrentTable | null = null
  if (sidebar && sidebar.current_ds) {
    const ref = sidebar.current_tables[sidebar.current_ds]
    if (ref && ref.schema && ref.table) {
      current = { dsId: sidebar.current_ds, schema: ref.schema, table: ref.table }
    }
  }

  const selectTable = useCallback(
    (dsId: string, schema: string, table: string) => {
      updateSidebar((s) => ({
        ...s,
        current_ds: dsId,
        current_tables: { ...s.current_tables, [dsId]: { schema, table } },
      }))
    },
    [updateSidebar],
  )

  const toggleCollapsed = useCallback(() => {
    updateSidebar((s) => ({ ...s, collapsed: !s.collapsed }))
  }, [updateSidebar])

  const dsInfo = current ? datasources.filter((d) => d.id === current!.dsId)[0] : undefined
  const currentDsName = current ? (dsInfo ? dsInfo.name : current.dsId) : ''

  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'light' ? Sun : Monitor
  const themeLabel = themeMode === 'dark' ? '深色模式' : themeMode === 'light' ? '浅色模式' : '跟随系统'
  const avatarText = (me.display_name || me.username || '?').slice(0, 1).toUpperCase()

  if (!sidebarReady || !sidebar) {
    return (
      <div className="flex h-screen items-center justify-center ds-bg">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />正在加载工作台…</div>
      </div>
    )
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden ds-bg" data-testid="workbench">
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div className="ds-blob ds-blob-a" />
        <div className="ds-blob ds-blob-b" />
      </div>
      {/* top bar */}
      <div className="relative z-10 shrink-0 px-3 pt-3">
      <header className="ds-topbar relative z-20 flex h-14 shrink-0 items-center gap-2 rounded-[var(--r-shell)] border px-3 shadow-sm" data-testid="topbar">
        <Button variant="ghost" size="icon" className="rounded-[var(--r-shell-btn)]" onClick={toggleCollapsed} title={sidebar.collapsed ? '展开侧边栏' : '收起侧边栏'} aria-label="切换侧边栏" data-testid="btn-toggle-sidebar">
          <PanelLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2 pr-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-[var(--r-shell-logo)] bg-primary text-primary-foreground shadow-sm">
            <Compass className="h-4 w-4" />
          </div>
          <span className="hidden text-sm font-bold tracking-tight sm:inline">DataScope</span>
        </div>

        <div className="mx-1 hidden h-5 w-[1px] bg-border md:block" />

        <div className="flex min-w-0 flex-1 items-center gap-1 text-sm text-muted-foreground" data-testid="breadcrumb">
          {current ? (
            <>
              <Database className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="truncate">{currentDsName}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
              <span className="truncate">{current.schema}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
              <span className="truncate font-medium text-foreground">{current.table}</span>
            </>
          ) : (
            <span className="truncate text-xs">数据浏览工作台</span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="rounded-[var(--r-shell-btn)]" onClick={cycleTheme} title={`主题：${themeLabel}（点击切换）`} aria-label="切换主题" data-testid="btn-theme">
            <ThemeIcon className="h-4 w-4" />
          </Button>
          {me.role === 'admin' && (
            <Button variant="outline" size="sm" className="rounded-[var(--r-shell-btn)]" onClick={onOpenAdmin} data-testid="btn-admin">
              
              <Shield className="h-3.5 w-3.5" />管理后台
            </Button>
          )}
          <Button variant="ghost" size="icon" className="rounded-[var(--r-shell-btn)]" onClick={() => setSettingsOpen(true)} title="界面外观设置" aria-label="界面外观设置" data-testid="btn-settings">
            <Settings className="h-4 w-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="ml-1 flex items-center gap-2 rounded-full py-1 pl-1 pr-2.5 transition-colors hover:bg-accent" data-testid="user-menu">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{avatarText}</span>
                <span className="hidden max-w-[110px] truncate text-sm sm:inline">{me.display_name || me.username}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel className="px-2 py-1.5">
                <div className="text-sm font-medium text-foreground">{me.display_name || me.username}</div>
                <div className="text-xs font-normal text-muted-foreground">@{me.username} · {me.role === 'admin' ? '管理员' : '普通用户'}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator className="my-1 h-[1px] bg-border" />
              <DropdownMenuItem onSelect={() => setPwOpen(true)} data-testid="menu-change-password">
                <KeyRound className="h-4 w-4" />修改密码
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onLogout} data-testid="menu-logout">
                <LogOut className="h-4 w-4" />退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      </div>

      {/* body */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 overflow-hidden px-3 pb-3 pt-3">
        <Sidebar
          datasources={datasources}
          dsLoading={dsQuery.isLoading}
          dsError={dsQuery.error}
          onRefreshDs={() => { dsQuery.refetch() }}
          state={sidebar}
          onChange={updateSidebar}
          current={current}
          onSelectTable={selectTable}
          collapsed={sidebar.collapsed}
        />

        <main className={cn('flex min-w-0 flex-1 flex-col overflow-hidden', current ? 'glass-panel rounded-[var(--r-card)] border shadow-sm' : '')}>
          {current ? (
            <TableView
              key={`${current.dsId}|${current.schema}|${current.table}`}
              dsId={current.dsId}
              schema={current.schema}
              table={current.table}
              dsInfo={dsInfo}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center overflow-auto p-6">
              <div className="w-full max-w-xl text-center">
                <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                  <Table2 className="h-8 w-8" />
                </div>
                <h2 className="text-lg font-semibold">选择一张数据表开始浏览</h2>
                <p className="mt-2 text-sm text-muted-foreground">在左侧展开数据连接与模式，点击数据表即可查看数据。</p>
                <div className="mt-7 grid grid-cols-1 gap-3 text-left sm:grid-cols-3">
                  <div className="glass rounded-xl p-4">
                    <Filter className="mb-2 h-4 w-4 text-primary" />
                    <div className="text-sm font-medium">组合筛选与排序</div>
                    <p className="mt-1 text-xs text-muted-foreground">多条件筛选、点击表头排序、分页浏览大数据表。</p>
                  </div>
                  <div className="glass rounded-xl p-4">
                    <PencilLine className="mb-2 h-4 w-4 text-primary" />
                    <div className="text-sm font-medium">安全在线编辑</div>
                    <p className="mt-1 text-xs text-muted-foreground">双击单元格暂存修改，统一提交并在事务内生效。</p>
                  </div>
                  <div className="glass rounded-xl p-4">
                    <MousePointerClick className="mb-2 h-4 w-4 text-primary" />
                    <div className="text-sm font-medium">记住浏览偏好</div>
                    <p className="mt-1 text-xs text-muted-foreground">列宽、列显隐与最近筛选自动跟随你的账号保存。</p>
                  </div>
                </div>
                {datasources.length === 0 && !dsQuery.isLoading && (
                  <p className="mt-6 text-xs text-muted-foreground">当前账号暂无可访问的数据源，请联系管理员分配数据源权限。</p>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <ChangePasswordDialog open={pwOpen} onOpenChange={setPwOpen} onChanged={onLogout} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  )
}
