import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { PermEntry } from '../../lib/types'
import {
  Alert, Badge, Button, Checkbox, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, Table, THead, TBody, TR, TH, TD, cn,
} from '../ui'
import { toastSuccess, toastError } from '../toast'
import { Save, ShieldCheck, Info } from 'lucide-react'

type Cell = { permission: '' | 'read' | 'write'; can_export: boolean }

function keyOf(uid: string, did: string) {
  return uid + '|' + did
}

export default function PermsPanel() {
  const qc = useQueryClient()
  const permsQuery = useQuery({ queryKey: ['perms'], queryFn: () => api.getPerms() })
  const users = permsQuery.data?.users || []
  const datasources = permsQuery.data?.datasources || []

  const [orig, setOrig] = useState<Record<string, Cell>>({})
  const [matrix, setMatrix] = useState<Record<string, Cell>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!permsQuery.data) return
    const m: Record<string, Cell> = {}
    ;(permsQuery.data.entries || []).forEach((e: PermEntry) => {
      if (e.permission === 'read' || e.permission === 'write') {
        m[keyOf(e.user_id, e.datasource_id)] = { permission: e.permission, can_export: !!e.can_export }
      }
    })
    setOrig(m)
    setMatrix(m)
  }, [permsQuery.data])

  function getCell(uid: string, did: string): Cell {
    return matrix[keyOf(uid, did)] || { permission: '', can_export: false }
  }

  function setCell(uid: string, did: string, patch: Partial<Cell>) {
    const k = keyOf(uid, did)
    const cur = getCell(uid, did)
    const next: Cell = { ...cur, ...patch }
    if (next.permission === '') next.can_export = false
    setMatrix((prev) => ({ ...prev, [k]: next }))
  }

  const diffs = useMemo(() => {
    const out: PermEntry[] = []
    users.forEach((u) => {
      datasources.forEach((d) => {
        const k = keyOf(u.id, d.id)
        const cur = matrix[k] || { permission: '', can_export: false }
        const old = orig[k] || { permission: '', can_export: false }
        if (cur.permission !== old.permission || cur.can_export !== old.can_export) {
          out.push({ user_id: u.id, datasource_id: d.id, permission: cur.permission, can_export: cur.permission === '' ? false : cur.can_export })
        }
      })
    })
    return out
  }, [matrix, orig, users, datasources])

  async function save() {
    if (diffs.length === 0) return
    setSaving(true)
    try {
      const res = await api.putPerms(diffs)
      toastSuccess(`权限已保存（变更 ${diffs.length} 项）`)
      qc.invalidateQueries({ queryKey: ['perms'] })
      qc.invalidateQueries({ queryKey: ['datasources'] })
      // 保存后以服务端数据为准重新拉取
      void res
    } catch (err: any) {
      toastError(err?.message || '保存权限失败')
    } finally {
      setSaving(false)
    }
  }

  function reset() {
    setMatrix({ ...orig })
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div className="text-xs leading-relaxed">
            管理员隐含拥有全部数据源的全部权限（含导出），无需在矩阵中配置。普通用户未被授权的数据源在接口层返回 404（不暴露数据源是否存在）；
            只读权限仅允许浏览与查询，读写权限才可在线编辑与删除；<b>导出权限</b>独立于读写权限，需要单独勾选。取消“无权限”即撤销授权。
          </div>
        </div>
      </Alert>

      {permsQuery.isError && <Alert variant="destructive">加载权限数据失败：{(permsQuery.error as any)?.message || '未知错误'}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" />
          {users.length} 个普通用户 × {datasources.length} 个数据源
          {diffs.length > 0 && <Badge variant="warning">待保存变更 {diffs.length} 项</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={reset} disabled={diffs.length === 0 || saving}>撤销未保存变更</Button>
          <Button size="sm" onClick={save} disabled={diffs.length === 0 || saving} data-testid="perms-save">
            {saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />}保存权限
          </Button>
        </div>
      </div>

      {permsQuery.isLoading && <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground"><Spinner />加载权限矩阵…</div>}

      {!permsQuery.isLoading && !permsQuery.isError && (users.length === 0 || datasources.length === 0) && (
        <div className="glass rounded-xl border p-10 text-center text-sm text-muted-foreground">
          {users.length === 0 ? '暂无普通用户，请先在“用户管理”中创建普通用户。' : '暂无数据源，请先在“数据源管理”中创建数据源。'}
        </div>
      )}

      {!permsQuery.isLoading && !permsQuery.isError && users.length > 0 && datasources.length > 0 && (
        <div className="glass overflow-x-auto rounded-lg border">
          <Table data-testid="perms-table">
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="sticky left-0 z-10 min-w-[160px] bg-card">用户</TH>
                {datasources.map((d) => (
                  <TH key={d.id} className="min-w-[150px]">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-foreground">{d.name}</span>
                      {d.read_only && <Badge variant="muted" className="text-[10px]">只读库</Badge>}
                      {!d.enabled && <Badge variant="destructive" className="text-[10px]">停用</Badge>}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] font-normal text-muted-foreground">{d.driver}</div>
                  </TH>
                ))}
              </TR>
            </THead>
            <TBody>
              {users.map((u) => (
                <TR key={u.id} className={cn(!u.enabled && 'opacity-60')}>
                  <TD className="sticky left-0 z-10 bg-card">
                    <div className="text-sm font-medium">{u.display_name || u.username}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">@{u.username}{!u.enabled ? ' · 已禁用' : ''}</div>
                  </TD>
                  {datasources.map((d) => {
                    const cell = getCell(u.id, d.id)
                    const isWriteDisabled = d.read_only
                    return (
                      <TD key={d.id} className="align-top">
                        <div className="flex flex-col gap-1.5">
                          <Select
                            value={cell.permission === '' ? '__none__' : cell.permission}
                            onValueChange={(v) => setCell(u.id, d.id, { permission: v === '__none__' ? '' : (v as 'read' | 'write') })}
                          >
                            <SelectTrigger className="h-8 w-[112px] text-xs" data-testid={`perm-select-${u.username}-${d.name}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">无权限</SelectItem>
                              <SelectItem value="read">只读</SelectItem>
                              <SelectItem value="write" disabled={isWriteDisabled}>{isWriteDisabled ? '读写（数据源只读）' : '读写'}</SelectItem>
                            </SelectContent>
                          </Select>
                          <label className={cn('flex items-center gap-1.5 text-xs select-none', cell.permission === '' ? 'text-muted-foreground/50' : 'cursor-pointer text-muted-foreground')}>
                            <Checkbox
                              checked={cell.can_export}
                              disabled={cell.permission === ''}
                              onCheckedChange={(v) => setCell(u.id, d.id, { can_export: v === true })}
                              data-testid={`perm-export-${u.username}-${d.name}`}
                            />
                            可导出
                          </label>
                        </div>
                      </TD>
                    )
                  })}
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </div>
  )
}
