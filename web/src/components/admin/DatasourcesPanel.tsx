import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { ColumnRule, DatasourceAdmin, DriverInfo, LabelItem } from '../../lib/types'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter,
  AlertDialogCancel, AlertDialogAction,
  Alert, Badge, Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
  Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Spinner, Tabs, TabsList, TabsTrigger, TabsContent,
  Table, THead, TBody, TR, TH, TD, Textarea, cn, PasswordInput,} from '../ui'
import { toastError, toastSuccess } from '../toast'
import { shortTime } from '../../lib/format'
import { Database, Plus, RefreshCw, Server, Pencil, Trash2, PlugZap, Save, X, ShieldAlert, Tag, Info, AlertTriangle } from 'lucide-react'
import {
  applyOptionChange, driverDisplayLabel, getDriverGuide, getOptionBool, getSelectOptionValue, mergeJsonExample, parseOptionsText,
} from '../../lib/driverGuide'

/* =================== Labels Panel =================== */
function LabelsPanel({ dsId }: { dsId: string }) {
  const qc = useQueryClient()
  const labelsQuery = useQuery({ queryKey: ['labels', dsId], queryFn: () => api.getLabels(dsId) })
  const [rows, setRows] = useState<LabelItem[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (labelsQuery.data) {
      setRows((labelsQuery.data.items || []).map((l) => ({ ...l })))
      setDirty(false)
      setError('')
    }
  }, [labelsQuery.data])

  function updateRow(i: number, patch: Partial<LabelItem>) {
    const next = rows.slice()
    next[i] = { ...next[i], ...patch }
    setRows(next)
    setDirty(true)
    setError('')
  }

  function addRow() {
    setRows([...rows, { schema_name: '', table_name: '', column_name: '', label: '' }])
    setDirty(true)
  }

  function removeRow(i: number) {
    setRows(rows.filter((_, idx) => idx !== i))
    setDirty(true)
  }

  async function save() {
    const out: LabelItem[] = []
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const label = r.label.trim()
      if (!label) continue
      if (!r.schema_name.trim() || !r.table_name.trim()) {
        setError(`第 ${i + 1} 行：模式名与表名不能为空`)
        return
      }
      out.push({ schema_name: r.schema_name.trim(), table_name: r.table_name.trim(), column_name: r.column_name.trim(), label })
    }
    setSaving(true)
    setError('')
    try {
      await api.putLabels(dsId, out)
      toastSuccess(`显示名配置已保存（共 ${out.length} 条）`)
      setDirty(false)
      qc.invalidateQueries({ queryKey: ['labels', dsId] })
    } catch (err: any) {
      setError(err?.message || '保存显示名失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Alert>
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div className="text-xs leading-relaxed">
            显示名用于替换模式、数据表与字段在界面中的展示名称（精确匹配，区分大小写）：<b>列名留空</b>表示设置表级显示名；表级与列级配置对所有用户生效。
          </div>
        </div>
      </Alert>
      {error && <Alert variant="destructive">{error}</Alert>}
      {labelsQuery.isLoading && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner />加载显示名配置…</div>}
      {labelsQuery.isError && <Alert variant="destructive">加载失败：{(labelsQuery.error as any)?.message || '未知错误'}</Alert>}
      {!labelsQuery.isLoading && !labelsQuery.isError && (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card/50">
            <Table>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH className="w-[20%]">模式名</TH>
                  <TH className="w-[22%]">表名</TH>
                  <TH className="w-[20%]">列名（留空 = 表级）</TH>
                  <TH className="w-[28%]">显示名</TH>
                  <TH className="w-[60px]"></TH>
                </TR>
              </THead>
              <TBody>
                {rows.length === 0 && (
                  <TR><TD colSpan={5} className="py-8 text-center text-xs text-muted-foreground">尚未配置显示名，点击下方“添加一条”开始配置</TD></TR>
                )}
                {rows.map((r, i) => (
                  <TR key={i}>
                    <TD><Input className="h-8 font-mono text-xs" placeholder="public" value={r.schema_name} onChange={(e) => updateRow(i, { schema_name: e.target.value })} data-testid={`label-schema-${i}`} /></TD>
                    <TD><Input className="h-8 font-mono text-xs" placeholder="表名" value={r.table_name} onChange={(e) => updateRow(i, { table_name: e.target.value })} data-testid={`label-table-${i}`} /></TD>
                    <TD><Input className="h-8 font-mono text-xs" placeholder="留空表示表级" value={r.column_name || ''} onChange={(e) => updateRow(i, { column_name: e.target.value })} data-testid={`label-column-${i}`} /></TD>
                    <TD><Input className="h-8 text-xs" placeholder="中文显示名" value={r.label} onChange={(e) => updateRow(i, { label: e.target.value })} data-testid={`label-value-${i}`} /></TD>
                    <TD><Button variant="ghost" size="icon-sm" onClick={() => removeRow(i)} aria-label="删除该条" data-testid={`label-remove-${i}`}><X className="h-4 w-4" /></Button></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={addRow} data-testid="label-add"><Plus className="h-3.5 w-3.5" />添加一条</Button>
            <div className="flex items-center gap-2">
              {dirty && <span className="text-xs text-warning">有未保存的修改</span>}
              <Button onClick={save} disabled={saving || !dirty} data-testid="label-save">
                {saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />}保存显示名
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/* =================== Column Rules Panel =================== */
function RulesPanel({ dsId }: { dsId: string }) {
  const qc = useQueryClient()
  const rulesQuery = useQuery({ queryKey: ['rules', dsId], queryFn: () => api.listRules(dsId) })
  const rules: ColumnRule[] = rulesQuery.data?.items || []

  const [schemaPat, setSchemaPat] = useState('*')
  const [tablePat, setTablePat] = useState('')
  const [colPat, setColPat] = useState('')
  const [mode, setMode] = useState<'masked' | 'hidden'>('masked')
  const [adding, setAdding] = useState(false)
  const [formErr, setFormErr] = useState('')
  const [ruleToDelete, setRuleToDelete] = useState<ColumnRule | null>(null)

  async function addRule(e: React.FormEvent) {
    e.preventDefault()
    if (!tablePat.trim() || !colPat.trim()) {
      setFormErr('表名匹配与字段名匹配不能为空')
      return
    }
    setAdding(true); setFormErr('')
    try {
      await api.addRule(dsId, {
        schema_pattern: schemaPat.trim() || '*',
        table_pattern: tablePat.trim(),
        column_pattern: colPat.trim(),
        mode,
      })
      toastSuccess('敏感列规则已添加')
      setTablePat(''); setColPat(''); setMode('masked')
      qc.invalidateQueries({ queryKey: ['rules', dsId] })
    } catch (err: any) {
      setFormErr(err?.message || '添加规则失败')
    } finally {
      setAdding(false)
    }
  }

  async function deleteRule(rule: ColumnRule) {
    try {
      await api.deleteRule(dsId, rule.id)
      toastSuccess('规则已删除')
      qc.invalidateQueries({ queryKey: ['rules', dsId] })
    } catch (err: any) {
      toastError(err?.message || '删除规则失败')
    }
    setRuleToDelete(null)
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="text-xs leading-relaxed">
            敏感列规则仅对<b>普通用户</b>生效（管理员始终可见原值）。匹配符支持 <code className="rounded bg-muted px-1">*</code>（任意多个字符）与 <code className="rounded bg-muted px-1">?</code>（单个字符）。
            <b>掩码</b>：保留前 3 位与后 4 位，中间以 * 替代，长度 ≤ 7 时全部掩码；<b>隐藏</b>：字段完全不可见（接口不返回）。
            被掩码或隐藏的列不可筛选、排序、编辑与导出。
          </div>
        </div>
      </Alert>

      <form onSubmit={addRule} className="rounded-lg border bg-card/50 p-3" noValidate>
        <div className="mb-2 text-sm font-semibold">新增规则</div>
        {formErr && <Alert variant="destructive" className="mb-2">{formErr}</Alert>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
          <div className="flex flex-col gap-1">
            <Label htmlFor="rule-schema">模式匹配</Label>
            <Input id="rule-schema" className="h-8 font-mono text-xs" placeholder="*" value={schemaPat} onChange={(e) => setSchemaPat(e.target.value)} data-testid="rule-schema" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="rule-table">表名匹配</Label>
            <Input id="rule-table" className="h-8 font-mono text-xs" placeholder="如 t_user 或 *" value={tablePat} onChange={(e) => setTablePat(e.target.value)} data-testid="rule-table" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="rule-col">字段名匹配</Label>
            <Input id="rule-col" className="h-8 font-mono text-xs" placeholder="如 phone 或 *_id" value={colPat} onChange={(e) => setColPat(e.target.value)} data-testid="rule-column" />
          </div>
          <div className="flex flex-col gap-1">
            <Label>处理方式</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as 'masked' | 'hidden')}>
              <SelectTrigger className="h-8 text-xs" data-testid="rule-mode"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="masked">掩码（部分遮蔽）</SelectItem>
                <SelectItem value="hidden">隐藏（完全不可见）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button type="submit" className="h-8 w-full" disabled={adding} data-testid="rule-add">
              {adding ? <Spinner /> : <Plus className="h-3.5 w-3.5" />}添加规则
            </Button>
          </div>
        </div>
      </form>

      {rulesQuery.isError && <Alert variant="destructive">加载规则失败：{(rulesQuery.error as any)?.message || '未知错误'}</Alert>}
      <div className="overflow-x-auto rounded-lg border bg-card/50">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>模式匹配</TH>
              <TH>表名匹配</TH>
              <TH>字段名匹配</TH>
              <TH>处理方式</TH>
              <TH>创建时间</TH>
              <TH className="text-right">操作</TH>
            </TR>
          </THead>
          <TBody>
            {rulesQuery.isLoading && <TR><TD colSpan={6} className="py-6 text-center"><Spinner className="mx-auto" /></TD></TR>}
            {!rulesQuery.isLoading && rules.length === 0 && (
              <TR><TD colSpan={6} className="py-8 text-center text-xs text-muted-foreground">尚未配置敏感列规则</TD></TR>
            )}
            {rules.map((r) => (
              <TR key={r.id} data-testid={`rule-row-${r.id}`}>
                <TD className="font-mono text-xs">{r.schema_pattern}</TD>
                <TD className="font-mono text-xs">{r.table_pattern}</TD>
                <TD className="font-mono text-xs">{r.column_pattern}</TD>
                <TD>{r.mode === 'hidden' ? <Badge variant="destructive">隐藏</Badge> : <Badge variant="warning">掩码</Badge>}</TD>
                <TD className="text-xs text-muted-foreground">{shortTime(r.created_at)}</TD>
                <TD className="text-right">
                  <Button variant="ghost" size="sm" onClick={() => setRuleToDelete(r)} data-testid={`rule-delete-${r.id}`}>
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />删除
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      <AlertDialog open={!!ruleToDelete} onOpenChange={(v) => { if (!v) setRuleToDelete(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除该敏感列规则？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后 {ruleToDelete ? `「${ruleToDelete.schema_pattern}.${ruleToDelete.table_pattern}.${ruleToDelete.column_pattern}」` : ''} 对应的字段将对普通用户恢复可见（或不再掩码），请谨慎操作。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button variant="outline">取消</Button></AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="destructive" onClick={() => ruleToDelete && deleteRule(ruleToDelete)} data-testid="rule-delete-confirm">确认删除</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/* =================== Datasource form dialog =================== */
function DSFormDialog({
  open, onOpenChange, editing, drivers, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: DatasourceAdmin | null
  drivers: DriverInfo[]
  onSaved: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [driver, setDriver] = useState('postgres')
  const [host, setHost] = useState('')
  const [port, setPort] = useState('5432')
  const [database, setDatabase] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [optionsText, setOptionsText] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [portTouched, setPortTouched] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(''); setTestResult(null); setSaving(false); setTesting(false); setPortTouched(false)
    if (editing) {
      setName(editing.name); setDriver(editing.driver); setHost(editing.host); setPort(String(editing.port))
      setDatabase(editing.database); setUsername(editing.username); setPassword('')
      const opts = editing.options || {}
      setOptionsText(Object.keys(opts).length > 0 ? JSON.stringify(opts, null, 2) : '')
      setReadOnly(editing.read_only); setEnabled(editing.enabled)
    } else {
      const d0 = drivers[0]
      setName(''); setDriver(d0 ? d0.value : 'postgres'); setHost('')
      const p0 = drivers.filter((d) => d.value === (d0 ? d0.value : 'postgres'))[0]
      setPort(String(p0 ? p0.default_port : 5432)); setDatabase(''); setUsername(''); setPassword('')
      setOptionsText(''); setReadOnly(false); setEnabled(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])

  const curDriver = drivers.filter((d) => d.value === driver)[0]

  function changeDriver(v: string) {
    setDriver(v)
    setTestResult(null)
    setError('')
    const di = drivers.filter((d) => d.value === v)[0]
    if (di) {
      const oldDi = drivers.filter((d) => d.value === driver)[0]
      if (!portTouched || !port || (oldDi && port === String(oldDi.default_port))) {
        setPort(String(di.default_port))
      }
    }
    if (getDriverGuide(v).forceReadOnly) setReadOnly(true)
  }

  const parsedOpts = parseOptionsText(optionsText)
  const currentOpts = parsedOpts.value
  const guide = getDriverGuide(driver, currentOpts)

  function updateOption(key: string, value: any, def: any) {
    const next = applyOptionChange(optionsText, key, value, def)
    if (next !== null) {
      setOptionsText(next)
      setTestResult(null)
    }
  }

  function insertJsonExample() {
    const next = mergeJsonExample(optionsText, guide.jsonExample)
    if (next !== null) setOptionsText(next)
  }

  function parseOptions(): { ok: boolean; value?: Record<string, any>; err?: string } {
    const txt = optionsText.trim()
    if (!txt) return { ok: true, value: {} }
    try {
      const v = JSON.parse(txt)
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, err: '高级选项必须是 JSON 对象（例如 {"sslmode":"disable"}）' }
      return { ok: true, value: v }
    } catch {
      return { ok: false, err: '高级选项不是合法的 JSON，请检查格式' }
    }
  }

  function buildPayload(): { ok: boolean; data?: any; err?: string } {
    if (!name.trim()) return { ok: false, err: '请填写数据源名称' }
    if (!host.trim()) return { ok: false, err: '请填写主机地址' }
    const p = parseInt(port, 10)
    if (!/^\d+$/.test(port.trim()) || p <= 0 || p > 65535) return { ok: false, err: '端口号无效（1–65535）' }
    if (!database.trim()) return { ok: false, err: '请填写库名 / 服务名 / 模式名' }
    if (!username.trim()) return { ok: false, err: '请填写数据库用户名' }
    if (!editing && !password) return { ok: false, err: '请填写数据库密码' }
    const opt = parseOptions()
    if (!opt.ok) return { ok: false, err: opt.err }
    const data: any = {
      name: name.trim(), driver, host: host.trim(), port: p, database: database.trim(),
      username: username.trim(), options: opt.value, read_only: guide.forceReadOnly ? true : readOnly, enabled,
    }
    if (password) data.password = password
    return { ok: true, data }
  }

  async function testConn() {
    const built = buildPayload()
    // 编辑时允许留空密码（后端使用已保存密码）
    if (!built.ok) {
      setTestResult({ ok: false, msg: built.err || '请完善连接信息' })
      return
    }
    setTesting(true); setTestResult(null)
    try {
      const payload: any = {
        driver: built.data.driver, host: built.data.host, port: built.data.port, database: built.data.database,
        username: built.data.username, options: built.data.options,
      }
      if (editing) payload.id = editing.id
      if (password) payload.password = password
      const res = await api.testDS(payload)
      if (res.ok) setTestResult({ ok: true, msg: `连接成功（耗时 ${res.elapsed_ms} ms）` })
      else setTestResult({ ok: false, msg: '连接失败：' + (res.error || '未知错误') })
    } catch (err: any) {
      setTestResult({ ok: false, msg: err?.message || '测试连接失败' })
    } finally {
      setTesting(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const built = buildPayload()
    if (!built.ok) { setError(built.err || '请检查表单'); return }
    setSaving(true); setError('')
    try {
      let saved: DatasourceAdmin
      if (editing) {
        saved = await api.updateDS(editing.id, built.data)
        toastSuccess('数据源已更新')
      } else {
        saved = await api.createDS(built.data)
        toastSuccess('数据源已创建')
      }
      onSaved(saved.id)
      onOpenChange(false)
    } catch (err: any) {
      setError(err?.message || '保存数据源失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] !max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? `编辑数据源：${editing.name}` : '新建数据源'}</DialogTitle>
          <DialogDescription>数据库密码将使用 AES-256-GCM 加密后保存；编辑时密码留空表示保持原密码不变。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          {error && <Alert variant="destructive">{error}</Alert>}

          {/* 第一行：名称 + 数据库类型 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ds-name">数据源名称</Label>
              <Input id="ds-name" data-testid="ds-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 生产订单库" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>数据库类型</Label>
              <Select value={driver} onValueChange={changeDriver}>
                <SelectTrigger data-testid="ds-driver"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {drivers.map((d) => (
                    <SelectItem key={d.value} value={d.value}>{driverDisplayLabel(d)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 全宽黄色提示框：当前数据库类型的参数配置与接入引导 */}
          <div
            role="note"
            className="w-full rounded-[var(--r-dialog-card)] border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm dark:border-amber-500/45 dark:bg-amber-500/15"
            data-testid="ds-driver-guide"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">{guide.title}</div>
                <p className="mt-0.5 text-xs font-medium text-amber-900/90 dark:text-amber-100/90">{guide.summary}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-amber-950/90 dark:text-amber-100/90" data-testid="ds-driver-guide-tips">
                  {guide.tips.map((tip, i) => <li key={i}>{tip}</li>)}
                </ul>
              </div>
            </div>
          </div>

          {/* 连接参数 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ds-host">主机地址</Label>
              <Input id="ds-host" data-testid="ds-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder={guide.hostPlaceholder} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ds-port">端口</Label>
              <Input id="ds-port" data-testid="ds-port" value={port} onChange={(e) => { setPort(e.target.value); setPortTouched(true) }} placeholder="端口" inputMode="numeric" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ds-db">{guide.dbLabel}</Label>
              <Input id="ds-db" data-testid="ds-database" value={database} onChange={(e) => setDatabase(e.target.value)} placeholder={guide.dbPlaceholder} autoComplete="off" />
              {guide.dbHint && <span className="text-[11px] text-muted-foreground" data-testid="ds-db-hint">{guide.dbHint}</span>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ds-user">数据库用户名</Label>
              <Input id="ds-user" data-testid="ds-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" placeholder="数据库登录账号" />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="ds-pass">数据库密码{editing ? '（留空表示不修改）' : ''}</Label>
              <PasswordInput id="ds-pass" data-testid="ds-password" toggleTestId="ds-password-toggle" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder={editing ? '留空保持原密码' : '请输入密码'} />
            </div>
          </div>

          {/* 按类型提供的常用参数控件（自动同步到高级选项 JSON） */}
          {guide.options.length > 0 && (
            <div className="rounded-[var(--r-dialog-card)] border bg-card/50 p-3" data-testid="ds-driver-options">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{curDriver ? curDriver.label : driver} · 常用驱动参数</span>
                <span className="text-[11px] text-muted-foreground">修改后自动同步到下方高级选项；保持默认值则不写入额外参数</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {guide.options.map((f) => {
                  if (f.kind === 'select') {
                    return (
                      <div className="flex flex-col gap-1.5" key={f.key}>
                        <Label>{f.label}</Label>
                        <Select value={getSelectOptionValue(currentOpts, f)} onValueChange={(v) => updateOption(f.key, v, f.defaultValue)}>
                          <SelectTrigger data-testid={`ds-opt-${f.key}`} className="h-9 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {f.choices.map((c) => <SelectItem key={c.value} value={c.value} className="text-xs">{c.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )
                  }
                  return (
                    <div className="flex items-center justify-between gap-2 rounded-[var(--r-dialog-subitem)] border bg-card/60 px-3 py-2" key={f.key} data-testid={`ds-opt-card-${f.key}`}>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-medium">{f.label}</span>
                        {f.description && <span className="text-[11px] text-muted-foreground">{f.description}</span>}
                      </div>
                      <Switch checked={getOptionBool(currentOpts, f.key)} onCheckedChange={(v) => updateOption(f.key, v, f.defaultValue)} data-testid={`ds-opt-${f.key}`} />
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* 高级选项 JSON */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="ds-opts">高级选项（JSON，可选）</Label>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={insertJsonExample} disabled={!parsedOpts.ok} data-testid="ds-opt-example">
                <Plus className="h-3 w-3" />填入模式过滤示例
              </Button>
            </div>
            <Textarea id="ds-opts" data-testid="ds-options" rows={3} className="font-mono text-xs" value={optionsText} onChange={(e) => setOptionsText(e.target.value)} placeholder={guide.jsonExample} />
            {!parsedOpts.ok ? (
              <span className="text-xs text-destructive" data-testid="ds-opts-error">高级选项不是合法的 JSON 对象，请修正后再测试连接或保存</span>
            ) : (
              <span className="text-[11px] text-muted-foreground">支持 include_schemas / exclude_schemas 控制左侧可见模式（数组或英文逗号分隔字符串）。</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-6 rounded-[var(--r-dialog-card)] border bg-card/50 px-3 py-2.5">
            <label className={cn('flex items-center gap-2 text-sm', guide.forceReadOnly ? 'cursor-not-allowed opacity-80' : 'cursor-pointer')}>
              <Switch checked={guide.forceReadOnly ? true : readOnly} disabled={!!guide.forceReadOnly} onCheckedChange={setReadOnly} data-testid="ds-readonly" />
              <span>只读数据源<SpanHint>{guide.forceReadOnly ? 'ClickHouse 驱动固定只读' : '开启后禁止任何在线编辑'}</SpanHint></span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Switch checked={enabled} onCheckedChange={setEnabled} data-testid="ds-enabled" />
              <span>启用<span className="ml-1 text-xs text-muted-foreground">停用后所有用户不可见</span></span>
            </label>
          </div>
          {testResult && (
            <Alert variant={testResult.ok ? 'success' : 'destructive'} data-testid="ds-test-result">{testResult.msg}</Alert>
          )}
          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={testConn} disabled={testing} data-testid="ds-test-btn">
              {testing ? <Spinner /> : <PlugZap className="h-4 w-4" />}测试连接
            </Button>
            <div className="flex-1" />
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
            <Button type="submit" disabled={saving} data-testid="ds-submit">
              {saving && <Spinner />}{editing ? '保存修改' : '创建数据源'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SpanHint({ children }: { children: React.ReactNode }) {
  return <span className="ml-1 text-xs text-muted-foreground">{children}</span>
}

/* =================== Main Panel =================== */
export default function DatasourcesPanel() {
  const qc = useQueryClient()
  const driversQuery = useQuery({ queryKey: ['drivers'], queryFn: () => api.drivers() })
  const drivers: DriverInfo[] = driversQuery.data?.drivers || []
  const dsQuery = useQuery({ queryKey: ['admin-ds'], queryFn: () => api.adminListDS() })
  const list: DatasourceAdmin[] = dsQuery.data?.items || []

  const [selectedId, setSelectedId] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<DatasourceAdmin | null>(null)
  const [testingId, setTestingId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<DatasourceAdmin | null>(null)
  const [detailTab, setDetailTab] = useState('basic')

  useEffect(() => {
    if (dsQuery.isLoading) return
    if (selectedId && list.some((d) => d.id === selectedId)) return
    if (selectedId && !list.some((d) => d.id === selectedId)) {
      setSelectedId('')
      return
    }
    if (list.length > 0) setSelectedId(list[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dsQuery.data, dsQuery.isLoading])

  const selected = list.filter((d) => d.id === selectedId)[0] || null

  function driverLabel(value: string): string {
    const d = drivers.filter((x) => x.value === value)[0]
    return d ? d.label : value
  }

  function openCreate() {
    setEditing(null)
    setFormOpen(true)
  }

  function openEdit(d: DatasourceAdmin) {
    setEditing(d)
    setFormOpen(true)
  }

  async function quickTest(d: DatasourceAdmin) {
    setTestingId(d.id)
    try {
      const res = await api.testDS({ id: d.id, driver: d.driver, host: d.host, port: d.port, database: d.database, username: d.username, options: d.options || {} })
      if (res.ok) toastSuccess(`「${d.name}」连接成功（${res.elapsed_ms} ms）`)
      else toastError(`「${d.name}」连接失败：${res.error || '未知错误'}`)
      qc.invalidateQueries({ queryKey: ['admin-ds'] })
    } catch (err: any) {
      toastError(err?.message || '测试连接失败')
    } finally {
      setTestingId('')
    }
  }

  async function doDelete(d: DatasourceAdmin) {
    try {
      await api.deleteDS(d.id)
      toastSuccess(`数据源「${d.name}」已删除`)
      setDeleteTarget(null)
      qc.invalidateQueries({ queryKey: ['admin-ds'] })
      qc.invalidateQueries({ queryKey: ['perms'] })
      qc.invalidateQueries({ queryKey: ['datasources'] })
    } catch (err: any) {
      toastError(err?.message || '删除数据源失败')
      setDeleteTarget(null)
    }
  }

  function onSaved(id: string) {
    qc.invalidateQueries({ queryKey: ['admin-ds'] })
    qc.invalidateQueries({ queryKey: ['perms'] })
    qc.invalidateQueries({ queryKey: ['datasources'] })
    setSelectedId(id)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-muted-foreground">共 {list.length} 个数据源 <span className="mx-1">·</span> 支持 MySQL / Doris / PostgreSQL / Vastbase / Oracle / 达梦 / SQL Server / ClickHouse</div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ['admin-ds'] })}>
            <RefreshCw className="h-3.5 w-3.5" />刷新
          </Button>
          <Button size="sm" onClick={openCreate} data-testid="ds-create-btn">
            <Plus className="h-4 w-4" />新建数据源
          </Button>
        </div>
      </div>

      {dsQuery.isError && <Alert variant="destructive">加载数据源失败：{(dsQuery.error as any)?.message || '未知错误'}</Alert>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
        {/* list */}
        <div className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto pr-1 ds-scroll" data-testid="ds-list">
          {dsQuery.isLoading && <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Spinner />加载数据源…</div>}
          {!dsQuery.isLoading && list.length === 0 && (
            <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
              <Database className="mx-auto mb-2 h-6 w-6 opacity-50" />
              暂未配置数据源
              <div className="mt-1">点击“新建数据源”接入数据库</div>
            </div>
          )}
          {list.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setSelectedId(d.id)}
              data-testid={`ds-card-${d.name}`}
              className={cn(
                'rounded-lg border bg-card/60 p-3 text-left transition-all hover:border-primary/40 hover:bg-card',
                selectedId === d.id ? 'border-primary ring-1 ring-primary/40 bg-card' : '',
                !d.enabled && 'opacity-65',
              )}
            >
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 shrink-0 text-primary" />
                <span className="flex-1 truncate text-sm font-semibold">{d.name}</span>
                {d.read_only && <Badge variant="muted" className="text-[10px]">只读</Badge>}
                {!d.enabled && <Badge variant="destructive" className="text-[10px]">停用</Badge>}
              </div>
              <div className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground">{d.host}:{d.port}/{d.database}</div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{driverLabel(d.driver)}</span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className={cn(
                      'inline-block h-1.5 w-1.5 rounded-full',
                      d.last_test_ok === true ? 'bg-emerald-500' : d.last_test_ok === false ? 'bg-destructive' : 'bg-muted-foreground/40',
                    )}
                  />
                  {d.last_test_ok === true ? '连接正常' : d.last_test_ok === false ? '连接失败' : '未测试'}
                </span>
              </div>
            </button>
          ))}
        </div>

        {/* detail */}
        <div className="glass min-h-[420px] rounded-xl border p-4" data-testid="ds-detail">
          {!selected ? (
            <div className="flex h-full min-h-[360px] flex-col items-center justify-center text-sm text-muted-foreground">
              <Database className="mb-2 h-8 w-8 opacity-40" />
              请选择左侧数据源查看详情与配置
            </div>
          ) : (
            <Tabs value={detailTab} onValueChange={setDetailTab} key={selected.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold" data-testid="ds-detail-name">{selected.name}</h3>
                    <Badge variant="secondary">{driverLabel(selected.driver)}</Badge>
                    {selected.read_only && <Badge variant="muted">只读</Badge>}
                    {selected.enabled ? <Badge variant="success">启用</Badge> : <Badge variant="destructive">停用</Badge>}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">{selected.host}:{selected.port}/{selected.database}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => quickTest(selected)} disabled={testingId === selected.id} data-testid="ds-detail-test">
                    {testingId === selected.id ? <Spinner /> : <PlugZap className="h-3.5 w-3.5" />}测试连接
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openEdit(selected)} data-testid="ds-detail-edit">
                    <Pencil className="h-3.5 w-3.5" />编辑
                  </Button>
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(selected)} data-testid="ds-detail-delete">
                    <Trash2 className="h-3.5 w-3.5" />删除
                  </Button>
                </div>
              </div>
              <TabsList className="mt-4">
                <TabsTrigger value="basic" data-testid="ds-tab-basic"><Info className="h-3.5 w-3.5" />基本信息</TabsTrigger>
                <TabsTrigger value="labels" data-testid="ds-tab-labels"><Tag className="h-3.5 w-3.5" />显示名管理</TabsTrigger>
                <TabsTrigger value="rules" data-testid="ds-tab-rules"><ShieldAlert className="h-3.5 w-3.5" />敏感列规则</TabsTrigger>
              </TabsList>
              <TabsContent value="basic">
                <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-[var(--r-card-inset)] border bg-card/50 p-4 text-sm sm:grid-cols-2">
                  {[
                    ['数据源 ID', selected.id, true],
                    ['名称', selected.name],
                    ['数据库类型', driverLabel(selected.driver)],
                    ['主机地址', selected.host, true],
                    ['端口', String(selected.port), true],
                    ['库名 / 服务名 / 模式名', selected.database, true],
                    ['数据库用户名', selected.username, true],
                    ['密码', selected.password_set ? '已配置（加密保存）' : '未配置'],
                    ['只读模式', selected.read_only ? '是（禁止在线编辑）' : '否'],
                    ['启用状态', selected.enabled ? '启用' : '停用'],
                    ['最近测试时间', shortTime(selected.last_test_at)],
                    ['最近测试结果', selected.last_test_ok === true ? '成功' : selected.last_test_ok === false ? '失败' : '未测试'],
                    ['授权用户数', String(selected.authorized_users)],
                    ['创建时间', shortTime(selected.created_at)],
                    ['更新时间', shortTime(selected.updated_at)],
                  ].map(([k, v, mono]) => (
                    <div key={String(k)} className="flex items-start justify-between gap-3 border-b border-dashed pb-2">
                      <span className="shrink-0 text-xs text-muted-foreground">{k}</span>
                      <span className={cn('break-all text-right text-xs', mono && 'font-mono')}>{v as string}</span>
                    </div>
                  ))}
                  <div className="sm:col-span-2">
                    <div className="mb-1 text-xs text-muted-foreground">高级选项</div>
                    <pre className="max-h-40 overflow-auto rounded-[var(--r-card-inset2)] bg-muted/60 p-2.5 font-mono text-[11px]">{JSON.stringify(selected.options || {}, null, 2)}</pre>
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="labels"><LabelsPanel dsId={selected.id} /></TabsContent>
              <TabsContent value="rules"><RulesPanel dsId={selected.id} /></TabsContent>
            </Tabs>
          )}
        </div>
      </div>

      {formOpen && (
        <DSFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          editing={editing}
          drivers={drivers}
          onSaved={onSaved}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除数据源「{deleteTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后将同时移除该数据源的显示名配置、敏感列规则以及所有用户的授权关系，且无法恢复。数据库本身的业务数据不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button variant="outline">取消</Button></AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="destructive" onClick={() => deleteTarget && doDelete(deleteTarget)} data-testid="ds-delete-confirm">确认删除</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
