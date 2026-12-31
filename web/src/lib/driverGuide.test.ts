import { describe, expect, it } from 'vitest'
import {
  applyOptionChange,
  driverDisplayLabel,
  getDriverGuide,
  getOptionBool,
  getOptionString,
  getSelectOptionValue,
  mergeJsonExample,
  parseOptionsText,
} from './driverGuide'

const ALL_DRIVERS = ['mysql', 'doris', 'postgres', 'vastbase', 'oracle', 'dm', 'sqlserver', 'clickhouse']

describe('driverGuide', () => {
  it('covers all 8 drivers with non-empty guidance, tips and valid jsonExample', () => {
    for (const d of ALL_DRIVERS) {
      const g = getDriverGuide(d)
      expect(g.title.length).toBeGreaterThan(2)
      expect(g.summary.length).toBeGreaterThan(5)
      expect(g.dbLabel.length).toBeGreaterThan(1)
      expect(g.tips.length).toBeGreaterThanOrEqual(2)
      expect(parseOptionsText(g.jsonExample).ok).toBe(true)
      // 结构化 select 选项的 value 不允许为空字符串（Radix Select 限制）
      for (const f of g.options) {
        if (f.kind === 'select') {
          expect(f.choices.length).toBeGreaterThan(0)
          for (const c of f.choices) expect(c.value).not.toBe('')
          expect(f.choices.some((c) => c.value === f.defaultValue)).toBe(true)
        }
      }
    }
  })

  it('clickhouse 强制只读且有 HTTPS 开关', () => {
    const g = getDriverGuide('clickhouse')
    expect(g.forceReadOnly).toBe(true)
    expect(g.options.some((f) => f.key === 'secure')).toBe(true)
    expect(g.tips.join(' ')).toContain('8123')
  })

  it('oracle 根据连接方式动态显示 服务名 或 SID，并提示 11g 分页兼容', () => {
    const service = getDriverGuide('oracle', { oracle_conn: 'service' })
    expect(service.dbLabel).toContain('服务名')
    const sid = getDriverGuide('oracle', { oracle_conn: 'sid' })
    expect(sid.dbLabel).toBe('SID')
    expect(sid.tips.join(' ')).toContain('ROWNUM')
  })

  it('driverDisplayLabel 对 ClickHouse 只追加一次“（只读）”', () => {
    expect(driverDisplayLabel({ label: 'ClickHouse', read_only: true })).toBe('ClickHouse（只读）')
    expect(driverDisplayLabel({ label: 'ClickHouse（只读）', read_only: true })).toBe('ClickHouse（只读）')
    expect(driverDisplayLabel({ label: 'MySQL 5.7 / 8.x', read_only: false })).toBe('MySQL 5.7 / 8.x')
    expect(driverDisplayLabel({ label: 'MySQL 5.7 / 8.x', read_only: true })).toBe('MySQL 5.7 / 8.x（只读）')
  })

  it('applyOptionChange 写非默认值、删默认值并保留其他 JSON 键', () => {
    const initial = ''
    const s1 = applyOptionChange(initial, 'oracle_compat', '11g', '12c')
    expect(s1).not.toBeNull()
    expect(parseOptionsText(s1!).value).toEqual({ oracle_compat: '11g' })

    const s2 = applyOptionChange(s1!, 'oracle_conn', 'sid', 'service')
    expect(parseOptionsText(s2!).value).toEqual({ oracle_compat: '11g', oracle_conn: 'sid' })

    // 改回默认值时删除键，保留其他键
    const s3 = applyOptionChange(s2!, 'oracle_conn', 'service', 'service')
    expect(parseOptionsText(s3!).value).toEqual({ oracle_compat: '11g' })

    // 全部删完后返回空字符串而非 "{}"
    const s4 = applyOptionChange(s3!, 'oracle_compat', '12c', '12c')
    expect(s4).toBe('')
  })

  it('非法 JSON 时不覆盖用户输入', () => {
    expect(applyOptionChange('{bad json', 'k', 'v', '')).toBeNull()
    expect(mergeJsonExample('{bad json', '{"include_schemas":["a"]}')).toBeNull()
  })

  it('mergeJsonExample 不覆盖已有同名键', () => {
    const merged = mergeJsonExample('{"include_schemas":["keep"],"extra":1}', '{"include_schemas":["new"],"exclude_schemas":["pg"]}')
    expect(merged).not.toBeNull()
    expect(parseOptionsText(merged!).value).toEqual({
      include_schemas: ['keep'], exclude_schemas: ['pg'], extra: 1,
    })
  })

  it('getOptionString / getOptionBool / getSelectOptionValue 读取 JSON 中的值', () => {
    const opts = { sslmode: 'require', ssl: true }
    expect(getOptionString(opts, 'sslmode', 'prefer')).toBe('require')
    expect(getOptionBool(opts, 'ssl')).toBe(true)
    expect(getOptionBool({ ssl: 'true' }, 'ssl')).toBe(true)
    const g = getDriverGuide('postgres', opts)
    const field = g.options[0]
    if (field.kind === 'select') {
      expect(getSelectOptionValue(opts, field)).toBe('require')
      expect(getSelectOptionValue({ sslmode: 'unknown_custom' }, field)).toBe('prefer')
    } else {
      throw new Error('expected select field')
    }
  })
})
