import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { Me, UserItem } from '../../lib/types'
import {
  Button, Input, Label, Alert, Badge, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Spinner, Table, THead, TBody, TR, TH, TD,
} from '../ui'
import { toastError, toastSuccess } from '../toast'
import { shortTime } from '../../lib/format'
import { UserPlus, Search, KeyRound, Pencil, RefreshCw, Upload } from 'lucide-react'
import UserImportDialog from './UserImportDialog'

function validatePassword(pw: string): string | null {
  if (pw.length < 8) return '密码长度至少 8 位'
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '密码必须同时包含字母和数字'
  return null
}

export default function UsersPanel({ me }: { me: Me }) {
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const tm = window.setTimeout(() => setDebounced(search.trim()), 300)
    return () => window.clearTimeout(tm)
  }, [search])

  const usersQuery = useQuery({
    queryKey: ['admin-users', debounced],
    queryFn: () => api.listUsers(debounced || undefined),
  })
  const users: UserItem[] = usersQuery.data?.items || []

  /* create dialog */
  const [createOpen, setCreateOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [cUsername, setCUsername] = useState('')
  const [cDisplay, setCDisplay] = useState('')
  const [cPassword, setCPassword] = useState('')
  const [cRole, setCRole] = useState<'user' | 'admin'>('user')
  const [cError, setCError] = useState('')
  const [cLoading, setCLoading] = useState(false)

  function resetCreate() {
    setCUsername(''); setCDisplay(''); setCPassword(''); setCRole('user'); setCError(''); setCLoading(false)
  }

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!/^[A-Za-z0-9_]{3,32}$/.test(cUsername.trim())) {
      setCError('用户名需为 3–32 位字母、数字或下划线')
      return
    }
    const pwErr = validatePassword(cPassword)
    if (pwErr) { setCError(pwErr); return }
    setCLoading(true); setCError('')
    try {
      await api.createUser({ username: cUsername.trim(), display_name: cDisplay.trim(), password: cPassword, role: cRole })
      toastSuccess(`用户 ${cUsername.trim()} 创建成功`)
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      qc.invalidateQueries({ queryKey: ['perms'] })
      setCreateOpen(false)
      resetCreate()
    } catch (err: any) {
      setCError(err?.message || '创建用户失败')
    } finally {
      setCLoading(false)
    }
  }

  /* edit dialog */
  const [editUser, setEditUser] = useState<UserItem | null>(null)
  const [eDisplay, setEDisplay] = useState('')
  const [eRole, setERole] = useState<'user' | 'admin'>('user')
  const [eError, setEError] = useState('')
  const [eLoading, setELoading] = useState(false)

  function openEdit(u: UserItem) {
    setEditUser(u); setEDisplay(u.display_name || ''); setERole(u.role); setEError(''); setELoading(false)
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editUser) return
    if (!eDisplay.trim()) { setEError('显示名不能为空'); return }
    setELoading(true); setEError('')
    try {
      await api.updateUser(editUser.id, { display_name: eDisplay.trim(), role: eRole })
      toastSuccess('用户信息已更新')
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      qc.invalidateQueries({ queryKey: ['perms'] })
      setEditUser(null)
    } catch (err: any) {
      setEError(err?.message || '更新用户失败')
    } finally {
      setELoading(false)
    }
  }

  /* reset password dialog */
  const [resetUser, setResetUser] = useState<UserItem | null>(null)
  const [rPassword, setRPassword] = useState('')
  const [rError, setRError] = useState('')
  const [rLoading, setRLoading] = useState(false)

  function openReset(u: UserItem) {
    setResetUser(u); setRPassword(''); setRError(''); setRLoading(false)
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault()
    if (!resetUser) return
    const pwErr = validatePassword(rPassword)
    if (pwErr) { setRError(pwErr); return }
    setRLoading(true); setRError('')
    try {
      await api.resetPassword(resetUser.id, rPassword)
      toastSuccess(`已重置 ${resetUser.username} 的密码`)
      setResetUser(null)
    } catch (err: any) {
      setRError(err?.message || '重置密码失败')
    } finally {
      setRLoading(false)
    }
  }

  async function toggleEnabled(u: UserItem, enabled: boolean) {
    try {
      await api.updateUser(u.id, { enabled })
      toastSuccess(enabled ? `已启用用户 ${u.username}` : `已禁用用户 ${u.username}`)
      qc.invalidateQueries({ queryKey: ['admin-users'] })
    } catch (err: any) {
      toastError(err?.message || '操作失败')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="搜索用户名或显示名…" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="user-search" />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ['admin-users'] })}>
            <RefreshCw className="h-3.5 w-3.5" />刷新
          </Button>
          <Button variant="outline" onClick={() => setImportOpen(true)} data-testid="user-import-btn">
            <Upload className="h-4 w-4" />批量导入
          </Button>
          <Button onClick={() => { resetCreate(); setCreateOpen(true) }} data-testid="user-create-btn">
            <UserPlus className="h-4 w-4" />新建用户
          </Button>
        </div>
      </div>

      {usersQuery.isError && (
        <Alert variant="destructive">加载用户失败：{(usersQuery.error as any)?.message || '未知错误'}</Alert>
      )}

      <div className="glass overflow-x-auto rounded-lg border">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>用户名</TH>
              <TH>显示名</TH>
              <TH>角色</TH>
              <TH>状态</TH>
              <TH>创建时间</TH>
              <TH>最近登录</TH>
              <TH className="text-right">操作</TH>
            </TR>
          </THead>
          <TBody>
            {usersQuery.isLoading && (
              <TR><TD colSpan={7} className="py-8 text-center"><Spinner className="mx-auto" /></TD></TR>
            )}
            {!usersQuery.isLoading && users.length === 0 && (
              <TR><TD colSpan={7} className="py-10 text-center text-sm text-muted-foreground">没有匹配的用户</TD></TR>
            )}
            {users.map((u) => (
              <TR key={u.id} data-testid={`user-row-${u.username}`} className={!u.enabled ? 'opacity-60' : ''}>
                <TD className="font-mono text-xs font-medium">{u.username}{u.id === me.id && <span className="ml-1.5 text-[10px] text-muted-foreground">(当前)</span>}</TD>
                <TD>{u.display_name || '—'}</TD>
                <TD>{u.role === 'admin' ? <Badge>管理员</Badge> : <Badge variant="secondary">普通用户</Badge>}</TD>
                <TD>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={u.enabled}
                      disabled={u.id === me.id}
                      onCheckedChange={(v) => toggleEnabled(u, v)}
                      aria-label={`切换 ${u.username} 启用状态`}
                      data-testid={`user-toggle-${u.username}`}
                    />
                    <span className="text-xs text-muted-foreground">{u.enabled ? '启用' : '禁用'}</span>
                  </div>
                </TD>
                <TD className="text-xs text-muted-foreground">{shortTime(u.created_at)}</TD>
                <TD className="text-xs text-muted-foreground">{shortTime(u.last_login_at)}</TD>
                <TD>
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(u)} data-testid={`user-edit-${u.username}`}>
                      <Pencil className="h-3.5 w-3.5" />编辑
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => openReset(u)} data-testid={`user-reset-${u.username}`}>
                      <KeyRound className="h-3.5 w-3.5" />重置密码
                    </Button>
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      {/* create dialog */}
      <Dialog open={createOpen} onOpenChange={(v) => { if (!v) resetCreate(); setCreateOpen(v) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>新建用户</DialogTitle>
            <DialogDescription>创建后用户即可使用用户名与密码登录，初始权限需在“权限矩阵”中分配。</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCreate} className="flex flex-col gap-3" noValidate>
            {cError && <Alert variant="destructive">{cError}</Alert>}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-username">用户名（3–32 位字母、数字或下划线）</Label>
              <Input id="new-username" data-testid="user-username" value={cUsername} onChange={(e) => setCUsername(e.target.value)} placeholder="例如 zhangsan" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-display">显示名</Label>
              <Input id="new-display" data-testid="user-display" value={cDisplay} onChange={(e) => setCDisplay(e.target.value)} placeholder="例如 张三" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-password">初始密码（至少 8 位，包含字母和数字）</Label>
              <Input id="new-password" data-testid="user-password" type="password" value={cPassword} onChange={(e) => setCPassword(e.target.value)} autoComplete="new-password" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>角色</Label>
              <Select value={cRole} onValueChange={(v) => setCRole(v as 'user' | 'admin')}>
                <SelectTrigger data-testid="user-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="user">普通用户</SelectItem>
                  <SelectItem value="admin">管理员（隐含全部权限）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={cLoading} data-testid="user-submit">
                {cLoading && <Spinner />}创建
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* batch import dialog */}
      <UserImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => {
          qc.invalidateQueries({ queryKey: ['admin-users'] })
          qc.invalidateQueries({ queryKey: ['perms'] })
        }}
      />

      {/* edit dialog */}
      <Dialog open={!!editUser} onOpenChange={(v) => { if (!v) setEditUser(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>编辑用户：{editUser?.username}</DialogTitle>
            <DialogDescription>修改显示名与角色。管理员角色将隐含拥有全部数据源的全部权限。</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitEdit} className="flex flex-col gap-3" noValidate>
            {eError && <Alert variant="destructive">{eError}</Alert>}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-display">显示名</Label>
              <Input id="edit-display" data-testid="user-edit-display" value={eDisplay} onChange={(e) => setEDisplay(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>角色</Label>
              <Select value={eRole} onValueChange={(v) => setERole(v as 'user' | 'admin')}>
                <SelectTrigger data-testid="user-edit-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="user">普通用户</SelectItem>
                  <SelectItem value="admin">管理员（隐含全部权限）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setEditUser(null)}>取消</Button>
              <Button type="submit" disabled={eLoading} data-testid="user-edit-submit">
                {eLoading && <Spinner />}保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* reset password dialog */}
      <Dialog open={!!resetUser} onOpenChange={(v) => { if (!v) setResetUser(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>重置密码：{resetUser?.username}</DialogTitle>
            <DialogDescription>重置后该用户需要使用新密码登录，旧密码立即失效。</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitReset} className="flex flex-col gap-3" noValidate>
            {rError && <Alert variant="destructive">{rError}</Alert>}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reset-password">新密码（至少 8 位，包含字母和数字）</Label>
              <Input id="reset-password" data-testid="user-reset-password" type="password" value={rPassword} onChange={(e) => setRPassword(e.target.value)} autoComplete="new-password" />
            </div>
            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setResetUser(null)}>取消</Button>
              <Button type="submit" disabled={rLoading} data-testid="user-reset-submit">
                {rLoading && <Spinner />}重置密码
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
