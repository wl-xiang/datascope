import type { Column, ColumnKind, Filter } from './types'

export interface OpDef {
  value: string
  label: string
  // symbol 是该条件的数学符号（如 >=、<=），仅用于界面提示，不参与无障碍名称计算。
  symbol?: string
}

const STRING_OPS: OpDef[] = [
  { value: 'starts_with', label: '开头是' },
  { value: 'ends_with', label: '结尾是' },
  { value: 'contains', label: '包含' },
  { value: 'not_contains', label: '不包含' },
  { value: 'eq', label: '等于', symbol: '=' },
  { value: 'ne', label: '不等于', symbol: '!=' },
  { value: 'is_null', label: '为空' },
  { value: 'not_null', label: '不为空' },
]

const NUMBER_OPS: OpDef[] = [
  { value: 'eq', label: '等于', symbol: '=' },
  { value: 'ne', label: '不等于', symbol: '!=' },
  { value: 'gt', label: '大于', symbol: '>' },
  { value: 'gte', label: '大于等于', symbol: '>=' },
  { value: 'lt', label: '小于', symbol: '<' },
  { value: 'lte', label: '小于等于', symbol: '<=' },
  { value: 'between', label: '区间', symbol: '~' },
  { value: 'is_null', label: '为空' },
  { value: 'not_null', label: '不为空' },
]

const DATE_OPS: OpDef[] = [
  { value: 'eq', label: '等于', symbol: '=' },
  { value: 'gte', label: '大于等于', symbol: '>=' },
  { value: 'lte', label: '小于等于', symbol: '<=' },
  { value: 'before', label: '早于', symbol: '<' },
  { value: 'after', label: '晚于', symbol: '>' },
  { value: 'between', label: '区间', symbol: '~' },
  { value: 'is_null', label: '为空' },
  { value: 'not_null', label: '不为空' },
]

const BOOL_OPS: OpDef[] = [
  { value: 'eq', label: '等于', symbol: '=' },
  { value: 'is_null', label: '为空' },
  { value: 'not_null', label: '不为空' },
]

export function opsForKind(kind: ColumnKind | string): OpDef[] {
  switch (kind) {
    case 'number':
      return NUMBER_OPS
    case 'date':
    case 'datetime':
      return DATE_OPS
    case 'bool':
      return BOOL_OPS
    case 'binary':
      return []
    case 'json':
    default:
      return STRING_OPS
  }
}

export function opLabel(op: string): string {
  const all = [...STRING_OPS, ...NUMBER_OPS, ...DATE_OPS, ...BOOL_OPS]
  const found = all.filter((o) => o.value === op)[0]
  return found ? found.label : op
}

// opSymbol 返回条件的数学符号（如 >=、<=），没有对应符号时返回空串。
export function opSymbol(op: string): string {
  const all = [...STRING_OPS, ...NUMBER_OPS, ...DATE_OPS, ...BOOL_OPS]
  const found = all.filter((o) => o.value === op)[0]
  return (found && found.symbol) || ''
}

export function needsValue(op: string): boolean {
  return op !== 'is_null' && op !== 'not_null'
}

/** 表头显示内容配置：字段名 / 字段注释 / 字段类型提示 */
export interface HeaderParts {
  name: boolean
  comment: boolean
  type: boolean
}

export const DEFAULT_HEADER_PARTS: HeaderParts = { name: true, comment: true, type: true }

/** parseHeaderParts 解析服务端保存的表头显示配置（default 表示默认组合）。 */
export function parseHeaderParts(raw: string | undefined | null): HeaderParts {
  const s = (raw || '').trim().toLowerCase()
  if (!s || s === 'default') return { ...DEFAULT_HEADER_PARTS }
  const out: HeaderParts = { name: false, comment: false, type: false }
  s.split(',').forEach((part) => {
    const k = part.trim()
    if (k === 'name') out.name = true
    else if (k === 'comment') out.comment = true
    else if (k === 'type') out.type = true
  })
  // 字段名与字段注释至少保留一项，否则回退到默认组合
  if (!out.name && !out.comment) return { ...DEFAULT_HEADER_PARTS }
  return out
}

/** formatHeaderParts 把表头显示配置序列化为服务端可存储的字符串。 */
export function formatHeaderParts(parts: HeaderParts): string {
  const out: string[] = []
  if (parts.name) out.push('name')
  if (parts.comment) out.push('comment')
  if (parts.type) out.push('type')
  return out.length > 0 ? out.join(',') : 'default'
}

/** colTypeText 返回字段的完整类型描述，如 VARCHAR2(128)、NUMBER(10,2)。 */
export function colTypeText(col: Column): string {
  const t = (col.data_type || '').trim()
  if (col.kind === 'number' && col.precision > 0) {
    return col.scale > 0 ? `${t}(${col.precision},${col.scale})` : `${t}(${col.precision})`
  }
  if (!t && col.length > 0 && col.kind === 'string') return `VARCHAR(${col.length})`
  return t || (col.kind || '')
}

export interface HeaderText {
  primary: string
  secondary: string
  typeText: string
  /** true 表示三项全选、空间不足，字段类型改用悬停提示展示 */
  typeInTooltip: boolean
}

/**
 * buildHeaderText 按显示配置生成表头主行与副行文本。
 * 表头最多容纳两项：三项全选时字段类型改为悬停提示；
 * 主行优先级为「字段注释 → 字段名 → 字段类型」。
 */
export function buildHeaderText(col: Column, parts: HeaderParts): HeaderText {
  const comment = (col.display_name || col.label || '').trim()
  const name = col.name || ''
  const typeText = colTypeText(col)
  const selected = [parts.name, parts.comment, parts.type].filter(Boolean).length
  // 三项全选时表头放不下，字段类型退化为悬停提示
  const inlineType = parts.type && selected < 3
  const items: string[] = []
  if (parts.comment && comment) items.push(comment)
  if (parts.name && name) items.push(name)
  if (inlineType) items.push(typeText)
  const primary = items[0] || name || typeText
  const secondary = items[1] && items[1] !== primary ? items[1] : ''
  return { primary, secondary, typeText, typeInTooltip: parts.type && !inlineType }
}

export function isIntegerColumn(col: Column): boolean {
  if (col.kind !== 'number') return false
  const t = (col.data_type || '').toLowerCase()
  if (t.indexOf('decimal') >= 0 || t.indexOf('numeric') >= 0 || t.indexOf('number') >= 0) {
    return col.scale === 0
  }
  if (t.indexOf('float') >= 0 || t.indexOf('double') >= 0 || t.indexOf('real') >= 0) return false
  return true
}

export function isDateColumn(col: Column): boolean {
  return col.kind === 'date' || col.kind === 'datetime'
}

export function formatGroupedNumber(s: string): string {
  let sign = ''
  if (s.charAt(0) === '-') {
    sign = '-'
    s = s.slice(1)
  }
  const dot = s.indexOf('.')
  let intPart = dot >= 0 ? s.slice(0, dot) : s
  const frac = dot >= 0 ? s.slice(dot) : ''
  if (!/^\d+$/.test(intPart)) return sign + s
  let out = ''
  let count = 0
  for (let i = intPart.length - 1; i >= 0; i--) {
    out = intPart.charAt(i) + out
    count++
    if (count % 3 === 0 && i > 0) out = ',' + out
  }
  return sign + out + frac
}

export interface CellDisplay {
  text: string
  align: 'left' | 'right' | 'center'
  isNull: boolean
  mono: boolean
}

/** 单元格复制内容：取原始值（数值不带千分位，便于粘贴回表格），空值复制空串 */
export function copyValueFor(col: Column, value: any): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

export function formatCell(col: Column, value: any): CellDisplay {
  if (value === null || value === undefined) {
    return { text: '空', align: col.kind === 'number' ? 'right' : 'left', isNull: true, mono: false }
  }
  if (typeof value === 'boolean') {
    return { text: value ? '是' : '否', align: 'center', isNull: false, mono: false }
  }
  if (col.kind === 'number') {
    const s = typeof value === 'number' ? String(value) : String(value)
    if (typeof value === 'number' && !isFinite(value)) return { text: s, align: 'right', isNull: false, mono: true }
    return { text: formatGroupedNumber(s), align: 'right', isNull: false, mono: false }
  }
  if (col.kind === 'binary') {
    return { text: String(value), align: 'left', isNull: false, mono: true }
  }
  if (col.kind === 'date' || col.kind === 'datetime') {
    return { text: String(value), align: 'left', isNull: false, mono: true }
  }
  return { text: String(value), align: 'left', isNull: false, mono: false }
}

export function formatAuditTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  const pad = (n: number) => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n)
}

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function isValidDateStr(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const y = parseInt(s.slice(0, 4), 10)
  const m = parseInt(s.slice(5, 7), 10)
  const d = parseInt(s.slice(8, 10), 10)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

export type DatePreset = '今天' | '昨天' | '近7天' | '近30天' | '本月' | '上月'
export const DATE_PRESETS: DatePreset[] = ['今天', '昨天', '近7天', '近30天', '本月', '上月']

// relativeDateRange computes a [start, end] date range (YYYY-MM-DD) in local time.
export function relativeDateRange(preset: DatePreset, base?: Date): [string, string] {
  const now = base ? new Date(base.getTime()) : new Date()
  now.setHours(0, 0, 0, 0)
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  switch (preset) {
    case '今天':
      return [toDateStr(now), toDateStr(now)]
    case '昨天': {
      const y1 = new Date(y, m, d - 1)
      return [toDateStr(y1), toDateStr(y1)]
    }
    case '近7天': {
      const start = new Date(y, m, d - 6)
      return [toDateStr(start), toDateStr(now)]
    }
    case '近30天': {
      const start = new Date(y, m, d - 29)
      return [toDateStr(start), toDateStr(now)]
    }
    case '本月': {
      const start = new Date(y, m, 1)
      const end = new Date(y, m + 1, 0)
      return [toDateStr(start), toDateStr(end)]
    }
    case '上月': {
      const start = new Date(y, m - 1, 1)
      const end = new Date(y, m, 0)
      return [toDateStr(start), toDateStr(end)]
    }
  }
  return [toDateStr(now), toDateStr(now)]
}

export interface FilterRow {
  column: string
  op: string
  value: string
  value2: string
}

// validateFilterRow validates a filter builder row locally; returns an error message or null.
export function validateFilterRow(row: FilterRow, col: Column | undefined, rowNumber: number): string | null {
  const prefix = `第 ${rowNumber} 行：`
  if (!row.column || !col) return prefix + '请选择字段'
  const name = col.display_name || col.label || col.name
  const ops = opsForKind(col.kind)
  if (!row.op || !ops.some((o) => o.value === row.op)) return `${prefix}'${name}' 请选择筛选条件`
  if (!needsValue(row.op)) return null
  const v = (row.value || '').trim()
  if (v === '') return `${prefix}'${name}' 请填写查询值`
  if (col.kind === 'number') {
    const integer = isIntegerColumn(col)
    const re = integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/
    if (!re.test(v)) return `${prefix}'${name}' 需要填写${integer ? '整数' : '数字'}`
    if (row.op === 'between') {
      const v2 = (row.value2 || '').trim()
      if (v2 === '') return `${prefix}'${name}' 请填写区间的结束值`
      if (!re.test(v2)) return `${prefix}'${name}' 的结束值需要填写${integer ? '整数' : '数字'}`
      if (parseFloat(v2) < parseFloat(v)) return `${prefix}'${name}' 的区间起始值不能大于结束值`
    }
  } else if (col.kind === 'date' || col.kind === 'datetime') {
    if (!isValidDateStr(v.slice(0, 10))) return `${prefix}'${name}' 请填写合法日期（YYYY-MM-DD）`
    if (row.op === 'between') {
      const v2 = (row.value2 || '').trim()
      if (v2 === '') return `${prefix}'${name}' 请填写区间的结束日期`
      if (!isValidDateStr(v2.slice(0, 10))) return `${prefix}'${name}' 的结束值请填写合法日期（YYYY-MM-DD）`
      if (v2.slice(0, 10) < v.slice(0, 10)) return `${prefix}'${name}' 的区间起始日期不能晚于结束日期`
    }
  } else if (col.kind === 'bool') {
    if (v !== 'true' && v !== 'false') return `${prefix}'${name}' 请选择是或否`
  }
  return null
}

// rowToFilter converts a validated builder row into the API filter payload.
export function rowToFilter(row: FilterRow, col: Column): Filter {
  const f: Filter = { column: row.column, op: row.op }
  if (!needsValue(row.op)) return f
  let v: any = row.value.trim()
  let v2: any = (row.value2 || '').trim()
  if (col.kind === 'number') {
    v = v
    v2 = v2
  } else if (col.kind === 'bool') {
    v = v === 'true'
  } else if (col.kind === 'datetime') {
    // datetime-local inputs may include "T" and minutes; normalize to a parseable format.
    if (v.indexOf('T') >= 0) v = v.replace('T', ' ')
    if (row.op === 'between') {
      if (v2.indexOf('T') >= 0) v2 = v2.replace('T', ' ')
      if (v2.length === 10) v2 = v2 + ' 23:59:59'
    } else if (row.op === 'lte') {
      // "小于等于"按当天末尾比较，避免漏掉当天 00:00 之后的数据
      v = v.replace(/(\d{4}-\d{2}-\d{2})[ T]00:00(:00)?$/, '$1 23:59:59')
    }
  } else if (col.kind === 'date') {
    v = v.slice(0, 10)
    v2 = v2.slice(0, 10)
  }
  f.value = v
  if (row.op === 'between') f.value2 = v2
  return f
}

export function filterToRow(f: Filter): FilterRow {
  let v = f.value === undefined || f.value === null ? '' : String(f.value)
  let v2 = f.value2 === undefined || f.value2 === null ? '' : String(f.value2)
  if (typeof f.value === 'boolean') v = f.value ? 'true' : 'false'
  if (typeof f.value2 === 'boolean') v2 = f.value2 ? 'true' : 'false'
  return { column: f.column, op: f.op, value: v, value2: v2 }
}

export function displayFilterChip(f: Filter, col: Column | undefined): string {
  const name = col ? col.display_name || col.label || col.name : f.column
  const label = opLabel(f.op)
  if (!needsValue(f.op)) return `${name} ${label}`
  const fmtVal = (v: any) => {
    if (v === undefined || v === null) return ''
    if (typeof v === 'boolean') return v ? '是' : '否'
    if (col && col.kind === 'number' && typeof v !== 'boolean') return formatGroupedNumber(String(v))
    return String(v)
  }
  if (f.op === 'between') return `${name} ${label} ${fmtVal(f.value)} ~ ${fmtVal(f.value2)}`
  if (f.op === 'contains' || f.op === 'not_contains' || f.op === 'starts_with' || f.op === 'ends_with') {
    return `${name} ${label} "${fmtVal(f.value)}"`
  }
  return `${name} ${label} ${fmtVal(f.value)}`
}

export function actionLabel(action: string): string {
  const map: Record<string, string> = {
    login: '登录',
    'user.create': '创建用户',
    'user.batch_import': '批量导入用户',
    'user.update': '更新用户',
    'user.reset_password': '重置密码',
    'user.change_password': '修改密码',
    'datasource.create': '创建数据源',
    'datasource.update': '更新数据源',
    'datasource.delete': '删除数据源',
    'datasource.test': '测试连接',
    'datasource.labels_update': '更新显示名',
    'datasource.rule_add': '新增敏感列规则',
    'datasource.rule_delete': '删除敏感列规则',
    'perm.update': '变更权限',
    'data.update': '修改数据',
    'data.delete': '删除行',
    export: '导出 CSV',
  }
  return map[action] || action
}

export function shortTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function filterSummaryText(filters: Filter[], cols: Column[]): string {
  return filters.map((f) => displayFilterChip(f, cols.filter((c) => c.name === f.column)[0])).join('，')
}
