import { describe, expect, it } from 'vitest'
import type { Column } from './types'
import {
  actionLabel,
  copyValueFor,
  displayFilterChip,
  filterToRow,
  formatCell,
  formatGroupedNumber,
  isIntegerColumn,
  isValidDateStr,
  needsValue,
  opLabel,
  opsForKind,
  relativeDateRange,
  rowToFilter,
  validateFilterRow,
} from './format'

function col(partial: Partial<Column>): Column {
  return {
    name: 'c',
    data_type: 'varchar',
    kind: 'string',
    nullable: true,
    length: 0,
    precision: 0,
    scale: 0,
    primary_key: false,
    comment: '',
    editable: true,
    ...partial,
  } as Column
}

describe('format helpers', () => {
  it('opsForKind and opLabel', () => {
    expect(opsForKind('number').map((o) => o.value)).toContain('between')
    expect(opsForKind('number').map((o) => o.value)).not.toContain('contains')
    expect(opsForKind('string').map((o) => o.value)).toContain('starts_with')
    expect(opsForKind('bool').map((o) => o.value)).toEqual(['eq', 'is_null', 'not_null'])
    expect(opsForKind('binary')).toEqual([])
    expect(opsForKind('datetime')).toEqual(opsForKind('date'))
    // 日期列补齐 >= / <= 比较符
    expect(opsForKind('date').map((o) => o.value)).toContain('gte')
    expect(opsForKind('date').map((o) => o.value)).toContain('lte')
    expect(opLabel('gte')).toBe('大于等于')
    expect(opLabel('lte')).toBe('小于等于')
    expect(opLabel('between')).toBe('区间')
    expect(opLabel('not_contains')).toBe('不包含')
    expect(opLabel('unknown_op')).toBe('unknown_op')
    expect(needsValue('is_null')).toBe(false)
    expect(needsValue('not_null')).toBe(false)
    expect(needsValue('eq')).toBe(true)
  })

  it('isIntegerColumn', () => {
    expect(isIntegerColumn(col({ kind: 'number', data_type: 'int' }))).toBe(true)
    expect(isIntegerColumn(col({ kind: 'number', data_type: 'bigint' }))).toBe(true)
    expect(isIntegerColumn(col({ kind: 'number', data_type: 'numeric', scale: 0 }))).toBe(true)
    expect(isIntegerColumn(col({ kind: 'number', data_type: 'numeric', scale: 2 }))).toBe(false)
    expect(isIntegerColumn(col({ kind: 'number', data_type: 'double' }))).toBe(false)
    expect(isIntegerColumn(col({ kind: 'string', data_type: 'varchar' }))).toBe(false)
  })

  it('formatGroupedNumber', () => {
    expect(formatGroupedNumber('1234567')).toBe('1,234,567')
    expect(formatGroupedNumber('-1234.56')).toBe('-1,234.56')
    expect(formatGroupedNumber('999')).toBe('999')
    expect(formatGroupedNumber('1000')).toBe('1,000')
    expect(formatGroupedNumber('abc')).toBe('abc')
  })

  it('formatCell', () => {
    expect(formatCell(col({ kind: 'string' }), null)).toEqual({ text: '空', align: 'left', isNull: true, mono: false })
    expect(formatCell(col({ kind: 'number' }), null)).toMatchObject({ text: '空', align: 'right', isNull: true })
    expect(formatCell(col({ kind: 'bool' }), true)).toMatchObject({ text: '是', align: 'center' })
    expect(formatCell(col({ kind: 'bool' }), false)).toMatchObject({ text: '否', align: 'center' })
    expect(formatCell(col({ kind: 'number' }), 12345)).toMatchObject({ text: '12,345', align: 'right', mono: false })
    expect(formatCell(col({ kind: 'number' }), 12.5)).toMatchObject({ text: '12.5', align: 'right' })
    expect(formatCell(col({ kind: 'binary' }), '<binary, 2 bytes>')).toMatchObject({ align: 'left', mono: true })
    expect(formatCell(col({ kind: 'date' }), '2024-01-02')).toMatchObject({ text: '2024-01-02', mono: true })
    expect(formatCell(col({ kind: 'string' }), 'hello')).toEqual({ text: 'hello', align: 'left', isNull: false, mono: false })
  })

  it('isValidDateStr', () => {
    expect(isValidDateStr('2024-02-29')).toBe(true)
    expect(isValidDateStr('2023-02-29')).toBe(false)
    expect(isValidDateStr('2024-13-01')).toBe(false)
    expect(isValidDateStr('2024-1-1')).toBe(false)
    expect(isValidDateStr('not-a-date')).toBe(false)
  })

  it('relativeDateRange is deterministic for a fixed base date', () => {
    const base = new Date(2024, 2, 15, 10, 30, 0) // 2024-03-15
    expect(relativeDateRange('今天', base)).toEqual(['2024-03-15', '2024-03-15'])
    expect(relativeDateRange('昨天', base)).toEqual(['2024-03-14', '2024-03-14'])
    expect(relativeDateRange('近7天', base)).toEqual(['2024-03-09', '2024-03-15'])
    expect(relativeDateRange('近30天', base)).toEqual(['2024-02-15', '2024-03-15'])
    expect(relativeDateRange('本月', base)).toEqual(['2024-03-01', '2024-03-31'])
    expect(relativeDateRange('上月', base)).toEqual(['2024-02-01', '2024-02-29'])
  })
})

describe('filter validation and conversion', () => {
  const intCol = col({ name: 'qty', kind: 'number', data_type: 'int', display_name: '数量' })
  const decCol = col({ name: 'price', kind: 'number', data_type: 'numeric', scale: 2 })
  const strCol = col({ name: 'status', kind: 'string', label: '状态' })
  const dateCol = col({ name: 'created_at', kind: 'date', data_type: 'date' })
  const boolCol = col({ name: 'active', kind: 'bool', data_type: 'boolean' })

  it('validates required column/op/value', () => {
    expect(validateFilterRow({ column: '', op: '', value: '', value2: '' }, undefined, 1)).toBe('第 1 行：请选择字段')
    expect(validateFilterRow({ column: 'qty', op: 'contains', value: '1', value2: '' }, intCol, 1)).toContain("'数量' 请选择筛选条件")
    expect(validateFilterRow({ column: 'qty', op: 'eq', value: ' ', value2: '' }, intCol, 2)).toBe("第 2 行：'数量' 请填写查询值")
    expect(validateFilterRow({ column: 'qty', op: 'is_null', value: '', value2: '' }, intCol, 1)).toBeNull()
    expect(validateFilterRow({ column: 'status', op: 'not_null', value: '', value2: '' }, strCol, 1)).toBeNull()
  })

  it('validates numbers incl. integers and between ranges', () => {
    expect(validateFilterRow({ column: 'qty', op: 'eq', value: '1.5', value2: '' }, intCol, 1)).toContain('需要填写整数')
    expect(validateFilterRow({ column: 'qty', op: 'eq', value: '3', value2: '' }, intCol, 1)).toBeNull()
    expect(validateFilterRow({ column: 'price', op: 'eq', value: '12.5', value2: '' }, decCol, 1)).toBeNull()
    expect(validateFilterRow({ column: 'price', op: 'eq', value: 'abc', value2: '' }, decCol, 1)).toContain('需要填写数字')
    expect(validateFilterRow({ column: 'qty', op: 'between', value: '1', value2: '' }, intCol, 1)).toContain('请填写区间的结束值')
    expect(validateFilterRow({ column: 'qty', op: 'between', value: '5', value2: '2' }, intCol, 1)).toContain('起始值不能大于结束值')
    expect(validateFilterRow({ column: 'qty', op: 'between', value: '2', value2: '5' }, intCol, 1)).toBeNull()
  })

  it('validates dates and bools', () => {
    expect(validateFilterRow({ column: 'created_at', op: 'eq', value: '2024-02-30', value2: '' }, dateCol, 1)).toContain('合法日期')
    expect(validateFilterRow({ column: 'created_at', op: 'eq', value: '2024-02-29', value2: '' }, dateCol, 1)).toBeNull()
    expect(validateFilterRow({ column: 'created_at', op: 'between', value: '2024-03-01', value2: '2024-02-01' }, dateCol, 1)).toContain('不能晚于')
    expect(validateFilterRow({ column: 'created_at', op: 'between', value: '2024-02-01', value2: '2024-02-29' }, dateCol, 1)).toBeNull()
    expect(validateFilterRow({ column: 'active', op: 'eq', value: 'yes', value2: '' }, boolCol, 1)).toContain('请选择是或否')
    expect(validateFilterRow({ column: 'active', op: 'eq', value: 'true', value2: '' }, boolCol, 1)).toBeNull()
  })

  it('rowToFilter / filterToRow roundtrip', () => {
    expect(rowToFilter({ column: 'qty', op: 'is_null', value: 'x', value2: '' }, intCol)).toEqual({ column: 'qty', op: 'is_null' })
    expect(rowToFilter({ column: 'active', op: 'eq', value: 'true', value2: '' }, boolCol)).toEqual({ column: 'active', op: 'eq', value: true })
    expect(rowToFilter({ column: 'created_at', op: 'between', value: '2024-01-01', value2: '2024-01-31' }, dateCol)).toEqual({ column: 'created_at', op: 'between', value: '2024-01-01', value2: '2024-01-31' })
    const dtCol = col({ name: 'ts', kind: 'datetime', data_type: 'timestamp' })
    expect(rowToFilter({ column: 'ts', op: 'between', value: '2024-01-01T08:00', value2: '2024-01-02' }, dtCol)).toEqual({ column: 'ts', op: 'between', value: '2024-01-01 08:00', value2: '2024-01-02 23:59:59' })
    expect(filterToRow({ column: 'active', op: 'eq', value: false })).toEqual({ column: 'active', op: 'eq', value: 'false', value2: '' })
    expect(filterToRow({ column: 'qty', op: 'between', value: 2, value2: 5 })).toEqual({ column: 'qty', op: 'between', value: '2', value2: '5' })
  })

  it('displayFilterChip', () => {
    expect(displayFilterChip({ column: 'status', op: 'eq', value: 'paid' }, strCol)).toBe('状态 等于 paid')
    expect(displayFilterChip({ column: 'status', op: 'contains', value: 'pa' }, strCol)).toBe('状态 包含 "pa"')
    expect(displayFilterChip({ column: 'qty', op: 'between', value: 1000, value2: 2000 }, intCol)).toBe('数量 区间 1,000 ~ 2,000')
    expect(displayFilterChip({ column: 'active', op: 'eq', value: true }, boolCol)).toBe('active 等于 是')
    expect(displayFilterChip({ column: 'status', op: 'is_null' }, strCol)).toBe('状态 为空')
    expect(displayFilterChip({ column: 'unknown_col', op: 'eq', value: 'x' }, undefined)).toBe('unknown_col 等于 x')
  })

  it('actionLabel covers known actions and falls back', () => {
    expect(actionLabel('login')).toBe('登录')
    expect(actionLabel('data.update')).toBe('修改数据')
    expect(actionLabel('datasource.create')).toBe('创建数据源')
    expect(actionLabel('custom.action')).toBe('custom.action')
  })

  it('copyValueFor 复制原始值（数值不带千分位、空值为空串）', () => {
    expect(copyValueFor(intCol, 1234.5)).toBe('1234.5')
    expect(copyValueFor(strCol, '已付款')).toBe('已付款')
    expect(copyValueFor(boolCol, true)).toBe('true')
    expect(copyValueFor(boolCol, false)).toBe('false')
    expect(copyValueFor(strCol, null)).toBe('')
    expect(copyValueFor(strCol, undefined)).toBe('')
    // 展示文本带千分位，复制值不带
    expect(formatCell(intCol, 1234567).text).toContain(',')
    expect(copyValueFor(intCol, 1234567)).toBe('1234567')
  })

  it('日期时间的“小于等于”取当天末尾，避免漏掉当天数据', () => {
    const dtCol = col({ name: 'ts', kind: 'datetime', data_type: 'timestamp' })
    expect(rowToFilter({ column: 'ts', op: 'lte', value: '2024-01-01 00:00', value2: '' }, dtCol)).toEqual({
      column: 'ts', op: 'lte', value: '2024-01-01 23:59:59',
    })
    expect(rowToFilter({ column: 'ts', op: 'gte', value: '2024-01-01 00:00', value2: '' }, dtCol)).toEqual({
      column: 'ts', op: 'gte', value: '2024-01-01 00:00',
    })
    // date 类型不需要补时间
    expect(rowToFilter({ column: 'created_at', op: 'lte', value: '2024-01-01', value2: '' }, dateCol)).toEqual({
      column: 'created_at', op: 'lte', value: '2024-01-01',
    })
  })
})
