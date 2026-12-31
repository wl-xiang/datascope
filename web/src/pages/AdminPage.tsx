import { useState } from 'react'
import SettingsDialog from '../components/SettingsDialog'
import type { Me } from '../lib/types'
import { Tabs, TabsList, TabsTrigger, TabsContent, Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '../components/ui'
import { useTheme } from '../hooks/useTheme'
import UsersPanel from '../components/admin/UsersPanel'
import DatasourcesPanel from '../components/admin/DatasourcesPanel'
import PermsPanel from '../components/admin/PermsPanel'
import AuditPanel from '../components/admin/AuditPanel'
import { ArrowLeft, Shield, Users, Database, ShieldCheck, ScrollText, Sun, Moon, Monitor, LogOut, KeyRound, Settings } from 'lucide-react'

export default function AdminPage({
  me, onBack, onLogout, onChangePassword,
}: {
  me: Me
  onBack: () => void
  onLogout: () => void
  onChangePassword: () => void
}) {
  const [tab, setTab] = useState('users')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [themeMode, , cycleTheme] = useTheme()
  const ThemeIcon = themeMode === 'dark' ? Moon : themeMode === 'light' ? Sun : Monitor
  const avatarText = (me.display_name || me.username || '?').slice(0, 1).toUpperCase()

  return (
    <div className="flex min-h-screen flex-col ds-bg" data-testid="admin-page">
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div className="ds-blob ds-blob-a" />
        <div className="ds-blob ds-blob-b" />
      </div>
      <div className="relative z-20 px-3 pt-3">
      <header className="ds-topbar sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 rounded-[var(--r-shell)] border px-3 shadow-sm">
        <Button variant="ghost" size="sm" onClick={onBack} data-testid="admin-back">
          <ArrowLeft className="h-4 w-4" />返回工作台
        </Button>
        <div className="mx-1 hidden h-5 w-[1px] bg-border sm:block" />
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-[var(--r-shell-logo)] bg-primary text-primary-foreground shadow-sm">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold leading-tight">管理后台</div>
            <div className="hidden text-[10px] leading-tight text-muted-foreground sm:block">用户 · 数据源 · 权限 · 审计</div>
          </div>
        </div>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" className="rounded-[var(--r-shell-btn)]" onClick={cycleTheme} title="切换主题" aria-label="切换主题">
          <ThemeIcon className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="icon" className="rounded-[var(--r-shell-btn)]" onClick={() => setSettingsOpen(true)} title="界面外观设置" aria-label="界面外观设置" data-testid="btn-settings">
          <Settings className="h-4 w-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2.5 transition-colors hover:bg-accent" data-testid="admin-user-menu">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{avatarText}</span>
              <span className="hidden max-w-[110px] truncate text-sm sm:inline">{me.display_name || me.username}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="px-2 py-1.5">
              <div className="text-sm font-medium text-foreground">{me.display_name || me.username}</div>
              <div className="text-xs font-normal text-muted-foreground">@{me.username} · 管理员</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="my-1 h-[1px] bg-border" />
            <DropdownMenuItem onSelect={onChangePassword}><KeyRound className="h-4 w-4" />修改密码</DropdownMenuItem>
            <DropdownMenuItem onSelect={onLogout}><LogOut className="h-4 w-4" />退出登录</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      </div>

      <main className="relative z-10 mx-auto w-full max-w-[1440px] flex-1 p-4 md:px-6 md:py-4">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-2 grid w-full grid-cols-2 sm:inline-flex sm:w-auto">
            <TabsTrigger value="users" data-testid="admin-tab-users"><Users className="h-4 w-4" />用户管理</TabsTrigger>
            <TabsTrigger value="datasources" data-testid="admin-tab-datasources"><Database className="h-4 w-4" />数据源管理</TabsTrigger>
            <TabsTrigger value="perms" data-testid="admin-tab-perms"><ShieldCheck className="h-4 w-4" />权限管理</TabsTrigger>
            <TabsTrigger value="audit" data-testid="admin-tab-audit"><ScrollText className="h-4 w-4" />审计日志</TabsTrigger>
          </TabsList>
          <TabsContent value="users"><UsersPanel me={me} /></TabsContent>
          <TabsContent value="datasources"><DatasourcesPanel /></TabsContent>
          <TabsContent value="perms"><PermsPanel /></TabsContent>
          <TabsContent value="audit"><AuditPanel /></TabsContent>
        </Tabs>
      </main>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  )
}
