import { useMemo, useState } from 'react'
import { Badge, Button, cn } from '../ui'
import { ChevronDown, ChevronRight } from 'lucide-react'

export interface OverviewScope {
  scope_type: 'connection' | 'schema' | 'table' | 'columns'
  schema_name: string
  table_name: string
  columns?: string[]
  permission: 'read' | 'write'
  can_export: boolean
}

export interface OverviewUser {
  id: string
  username: string
  display_name: string
  enabled: boolean
}

export interface OverviewDatasource {
  id: string
  name: string
  driver: string
  enabled: boolean
  read_only: boolean
}

function scopeText(s: OverviewScope): string {
  const perm = (s.permission === 'write' ? '读写' : '只读') + (s.can_export ? '·可导出' : '')
  if (s.scope_type === 'schema') return `模式级：${s.schema_name}（${perm}）`
  if (s.scope_type === 'table') return `表级：${s.schema_name}.${s.table_name}（${perm}）`
  if (s.scope_type === 'columns') {
    const cols = (s.columns || []).join('、')
    return `列级：${s.schema_name}.${s.table_name}（字段：${cols || '未配置'}）（${perm}）`
  }
  return `数据源级：整个连接（${perm}）`
}

const PREVIEW = 3

/**
 * 全部普通用户授权概览：置顶展示，默认最多 3 条记录，可“查看更多”展开全部，支持整体折叠。
 */
export default function PermsOverview({
  users, datasources, draft, selectedUserId, dirtyUserSet, onSelectUser,
}: {
  users: OverviewUser[]
  datasources: OverviewDatasource[]
  draft: Record<string, OverviewScope[]>
  selectedUserId: string
  dirtyUserSet: Set<string>
  onSelectUser: (id: string) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const rows = useMemo(() => {
    return users.map((u) => {
      const prefix = u.id + '|'
      const keys = Object.keys(draft).filter((k) => k.indexOf(prefix) === 0 && (draft[k] || []).length > 0)
      const summaries: string[] = []
      keys.slice(0, 4).forEach((k) => {
        const did = k.split('|')[1]
        const ds = datasources.filter((d) => d.id === did)[0]
        const list = draft[k] || []
        const label = ds ? ds.name : did
        if (list.length === 1) {
          summaries.push(`${label}：${scopeText(list[0])}`)
        } else {
          const kinds = list
            .map((s) => (s.scope_type === 'connection' ? '数据源级' : s.scope_type === 'schema' ? '模式级' : s.scope_type === 'columns' ? '列级' : '表级'))
            .filter((v, i, a) => a.indexOf(v) === i)
            .join('+')
          summaries.push(`${label}：${list.length} 条规则（${kinds}）`)
        }
      })
      return { user: u, dsCount: keys.length, summaries }
    })
  }, [users, draft, datasources])

  const visible = expanded ? rows : rows.slice(0, PREVIEW)

  return (
    <div className="glass rounded-[var(--r-card)] border" data-testid="perms-overview">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <button
          type="button"
          className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          data-testid="perms-overview-toggle"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
          全部普通用户授权概览
          <span className="font-normal text-muted-foreground">（{users.length} 位用户 · 点击「配置」切换下方编辑对象）</span>
        </button>
        {!collapsed && rows.length > PREVIEW && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setExpanded(!expanded)} data-testid="perms-overview-more">
            {expanded ? `收起为 ${PREVIEW} 条` : `查看更多（共 ${rows.length} 位）`}
          </Button>
        )}
      </div>
      {!collapsed && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="perms-overview-table">
            <thead>
              <tr className="border-b bg-muted/40 text-muted-foreground">
                <th className="px-3 py-2 font-medium">用户</th>
                <th className="px-3 py-2 font-medium">授权数据源数</th>
                <th className="px-3 py-2 font-medium">授权明细</th>
                <th className="px-3 py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ user: u, dsCount, summaries }) => (
                <tr
                  key={u.id}
                  className={cn('border-b last:border-0 hover:bg-accent/30', selectedUserId === u.id && 'bg-primary/5', !u.enabled && 'opacity-60')}
                  data-testid={`perm-overview-row-${u.username}`}
                >
                  <td className="px-3 py-2">
                    <div className="font-medium text-foreground">{u.display_name || u.username}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">@{u.username}</div>
                  </td>
                  <td className="px-3 py-2">
                    {dsCount} 个{dirtyUserSet.has(u.id) && <Badge variant="warning" className="ml-1.5 text-[10px]">未保存</Badge>}
                  </td>
                  <td className="max-w-[480px] truncate px-3 py-2 text-muted-foreground" title={summaries.join('；')}>
                    {summaries.length > 0 ? summaries.join('；') + (dsCount > 4 ? ` 等 ${dsCount} 个数据源` : '') : '暂无授权'}
                  </td>
                  <td className="px-3 py-2">
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => onSelectUser(u.id)} data-testid={`perm-config-user-${u.username}`}>
                      配置
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!expanded && rows.length > PREVIEW && (
            <div className="px-3 py-1.5 text-center text-[11px] text-muted-foreground" data-testid="perms-overview-hint">
              仅显示前 {PREVIEW} 条，共 {rows.length} 位用户，点击「查看更多」查看全部
            </div>
          )}
        </div>
      )}
    </div>
  )
}
