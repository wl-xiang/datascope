import { useEffect, useState } from 'react'
import type { Column } from '../lib/types'
import type { RowEdit } from '../store/editStore'
import { Button, Input, Textarea, Label, Alert, Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Badge } from './ui'
import { isIntegerColumn, isValidDateStr, formatCell } from '../lib/format'
import { PencilLine, RotateCcw } from 'lucide-react'

function rawToInput(col: Column, raw: any): { text: string; isNull: boolean } {
  if (raw === null || raw === undefined) return { text: '', isNull: true }
  if (typeof raw === 'boolean') return { text: raw ? 'true' : 'false', isNull: false }
  return { text: String(raw), isNull: false }
}

function validateValue(col: Column, text: string, isNull: boolean): string | null {
  if (isNull) {
    if (!col.nullable) return '该字段不可为空'
    return null
  }
  const name = col.display_name || col.label || col.name
  if (col.kind === 'number') {
    const v = text.trim()
    if (v === '') return `'${name}' 需要填写数字`
    const re = isIntegerColumn(col) ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/
    if (!re.test(v)) return `'${name}' 需要填写${isIntegerColumn(col) ? '整数' : '数字'}`
    if (col.scale > 0) {
      const dot = v.indexOf('.')
      if (dot >= 0 && v.length - dot - 1 > col.scale) return `'${name}' 小数位数不能超过 ${col.scale} 位`
    }
    if (col.scale === 0 && col.precision > 0) {
      const digits = v.replace(/^-/, '').replace(/^0+/, '')
      if (digits.length > col.precision) return `'${name}' 整数位数不能超过 ${col.precision} 位`
    }
    return null
  }
  if (col.kind === 'date') {
    if (!isValidDateStr(text.trim())) return `'${name}' 请填写合法日期（YYYY-MM-DD）`
    return null
  }
  if (col.kind === 'datetime') {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim())
    if (!m) return `'${name}' 请填写合法日期时间（YYYY-MM-DD HH:mm:ss）`
    if (!isValidDateStr(m[1])) return `'${name}' 请填写合法日期时间（YYYY-MM-DD HH:mm:ss）`
    const hh = parseInt(m[2], 10), mm = parseInt(m[3], 10), ss = m[4] ? parseInt(m[4], 10) : 0
    if (hh > 23 || mm > 59 || ss > 59) return `'${name}' 请填写合法日期时间（YYYY-MM-DD HH:mm:ss）`
    return null
  }
  if (col.kind === 'bool') {
    if (text !== 'true' && text !== 'false') return `'${name}' 请选择是或否`
    return null
  }
  // string / json
  if (col.kind !== 'json' && col.length > 0 && Array.from(text).length > col.length) {
    return `'${name}' 长度不能超过 ${col.length} 个字符`
  }
  return null
}

export default function EditDrawer({
  open, onOpenChange, rowIndex, initialColumn, editableColumns, pkColumns, row, pk, queued, onQueue, onUndo,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  rowIndex: number
  initialColumn: string
  editableColumns: Column[]
  pkColumns: Column[]
  row: Record<string, any>
  pk: Record<string, any>
  queued?: RowEdit
  onQueue: (rowIndex: number, pk: Record<string, any>, column: string, originalValue: any, newValue: any) => void
  onUndo: (rowIndex: number, column: string) => void
}) {
  const [colName, setColName] = useState(initialColumn)
  const [text, setText] = useState('')
  const [isNull, setIsNull] = useState(false)
  const [error, setError] = useState('')

  const col = editableColumns.filter((c) => c.name === colName)[0] || editableColumns[0]

  useEffect(() => {
    if (!open) return
    const startCol = editableColumns.some((c) => c.name === initialColumn) ? initialColumn : (editableColumns[0] ? editableColumns[0].name : '')
    setColName(startCol)
    setError('')
  }, [open, initialColumn, rowIndex])

  useEffect(() => {
    if (!open || !col) return
    const q = queued && queued.changes && Object.prototype.hasOwnProperty.call(queued.changes, col.name) ? queued.changes[col.name] : undefined
    const hasQueued = queued ? Object.prototype.hasOwnProperty.call(queued.changes, col.name) : false
    if (hasQueued) {
      const init = rawToInput(col, q)
      setText(init.text)
      setIsNull(init.isNull)
    } else {
      const init = rawToInput(col, row[col.name])
      setText(init.text)
      setIsNull(init.isNull)
    }
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, colName, rowIndex])

  if (!col) return null

  const hasQueued = queued ? Object.prototype.hasOwnProperty.call(queued.changes || {}, col.name) : false
  const queuedVal = hasQueued ? queued!.changes[col.name] : undefined
  const colDisplay = col.display_name || col.label || col.name
  const origDisplay = formatCell(col, row[col.name]).text

  function save() {
    if (!col) return
    const msg = validateValue(col, text, isNull)
    if (msg) {
      setError(msg)
      return
    }
    let newValue: any
    if (isNull) newValue = null
    else if (col.kind === 'bool') newValue = text === 'true'
    else if (col.kind === 'datetime') newValue = text.trim().replace('T', ' ')
    else if (col.kind === 'date' || col.kind === 'number') newValue = text.trim()
    else newValue = text

    const origRaw = row[col.name]
    const unchanged = isNull
      ? origRaw === null || origRaw === undefined
      : (col.kind === 'bool'
          ? origRaw === (newValue === true)
          : (origRaw !== null && origRaw !== undefined && String(origRaw) === String(newValue)))
    if (unchanged) {
      if (hasQueued) onUndo(rowIndex, col.name)
      onOpenChange(false)
      return
    }
    onQueue(rowIndex, pk, col.name, origRaw === undefined ? null : origRaw, newValue)
    onOpenChange(false)
  }

  function renderInput() {
    if (isNull) {
      return (
        <div className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground" data-testid="edit-null-preview">
          该字段将设置为 NULL（空）
        </div>
      )
    }
    if (col.kind === 'bool') {
      return (
        <Select value={text || 'true'} onValueChange={(v) => setText(v)}>
          <SelectTrigger data-testid="edit-input-select"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="true">是（true）</SelectItem>
            <SelectItem value="false">否（false）</SelectItem>
          </SelectContent>
        </Select>
      )
    }
    if (col.kind === 'json') {
      return <Textarea data-testid="edit-input" rows={5} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} placeholder="请输入 JSON 文本" />
    }
    const placeholder =
      col.kind === 'date' ? 'YYYY-MM-DD' :
      col.kind === 'datetime' ? 'YYYY-MM-DD HH:mm:ss' :
      col.kind === 'number' ? (isIntegerColumn(col) ? '请输入整数' : '请输入数字') : '请输入新值'
    return (
      <Input
        data-testid="edit-input"
        autoFocus
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          }
        }}
      />
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent widthClass="max-w-[520px]" data-testid="edit-drawer">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <PencilLine className="h-4 w-4" />
            </div>
            <SheetTitle>编辑单元格</SheetTitle>
          </div>
          <SheetDescription>修改内容会先暂存在本地，点击“提交修改”后才会写入数据库。</SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4">
          <div className="rounded-lg border bg-card/60 p-3">
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">行定位（主键）</div>
            <div className="flex flex-wrap gap-1.5">
              {pkColumns.length === 0 && <span className="text-xs text-muted-foreground">无主键</span>}
              {pkColumns.map((c) => (
                <Badge key={c.name} variant="secondary" className="font-mono">
                  {c.display_name || c.label || c.name} = {formatCell(c, row[c.name]).text}
                </Badge>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>选择字段</Label>
            <Select value={col.name} onValueChange={(v) => { setColName(v); setError('') }}>
              <SelectTrigger data-testid="edit-col-select"><SelectValue /></SelectTrigger>
              <SelectContent>
                {editableColumns.map((c) => (
                  <SelectItem key={c.name} value={c.name}>{c.display_name || c.label || c.name}（{c.data_type}）</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-lg border bg-card/60 p-3 text-xs">
            <div><span className="text-muted-foreground">字段名：</span><span className="font-mono">{col.name}</span></div>
            <div><span className="text-muted-foreground">类型：</span><span className="font-mono">{col.data_type}</span></div>
            <div><span className="text-muted-foreground">可空：</span>{col.nullable ? '是' : '否'}</div>
            <div><span className="text-muted-foreground">长度/精度：</span>{col.length > 0 ? col.length : (col.precision > 0 ? `${col.precision}${col.scale >= 0 ? ',' + col.scale : ''}` : '—')}</div>
            <div className="col-span-2"><span className="text-muted-foreground">当前原值：</span><span className="font-mono break-all">{origDisplay}</span></div>
          </div>

          {hasQueued && (
            <Alert variant="warning">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">该字段已有待提交修改</div>
                  <div className="mt-0.5 text-xs">暂存的新值：<span className="font-mono">{queuedVal === null ? 'NULL' : String(queuedVal)}</span></div>
                </div>
                <Button variant="outline" size="sm" onClick={() => { onUndo(rowIndex, col.name); setError('') }} data-testid="edit-undo">
                  <RotateCcw className="h-3.5 w-3.5" />撤销
                </Button>
              </div>
            </Alert>
          )}

          {error && <Alert variant="destructive" data-testid="edit-error">{error}</Alert>}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="edit-value">新值 — {colDisplay}</Label>
              {col.nullable && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                    checked={isNull}
                    onChange={(e) => setIsNull(e.target.checked)}
                    data-testid="edit-null"
                  />
                  设为 NULL
                </label>
              )}
            </div>
            {renderInput()}
            {col.kind === 'string' && col.length > 0 && (
              <div className="text-right text-[11px] text-muted-foreground">{Array.from(text).length} / {col.length}</div>
            )}
          </div>
        </div>

        <div className="mt-auto flex justify-end gap-2 border-t pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={save} data-testid="edit-save">暂存修改</Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
