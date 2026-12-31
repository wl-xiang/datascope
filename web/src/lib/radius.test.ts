import { describe, it, expect } from 'vitest'
import { nestedRadius, computeRadiusPlan } from './radius'

describe('nestedRadius 分段嵌套圆角公式', () => {
  it('d <= 0.5R 时 r = R - d（同心圆）', () => {
    expect(nestedRadius(16, 0, 12)).toBe(16)
    expect(nestedRadius(16, 1, 12)).toBe(15)
    expect(nestedRadius(16, 8, 12)).toBe(8) // d == 0.5R 边界仍走第一段
  })
  it('0.5R < d <= 1.25R 时 r 保持 0.5R', () => {
    expect(nestedRadius(16, 8.01, 12)).toBe(8)
    expect(nestedRadius(16, 12, 12)).toBe(8)
    expect(nestedRadius(16, 20, 12)).toBe(8) // d == 1.25R 上界
  })
  it('1.25R < d < 2R 时从 0.5R 线性过渡到 B', () => {
    // R=16 -> 0.5R=8, 2R=32; d=20 -> t=0, d=26 -> t=0.5, d=32 -> t=1
    expect(nestedRadius(16, 20, 12)).toBe(8)
    expect(nestedRadius(16, 26, 12)).toBe(10)
    expect(nestedRadius(16, 31.999, 12)).toBeCloseTo(12, 1)
    // B 小于 0.5R 的反向过渡也成立
    expect(nestedRadius(16, 26, 4)).toBe(6)
  })
  it('d >= 2R 时 r 保持 B', () => {
    expect(nestedRadius(16, 32, 12)).toBe(12)
    expect(nestedRadius(16, 40, 12)).toBe(12)
    expect(nestedRadius(12, 33, 16)).toBe(16)
  })
  it('短边一半限制最大半径，胶囊与非负边界安全', () => {
    expect(nestedRadius(32, 0, 32, 20)).toBe(10) // min(32, 20/2)=10
    expect(nestedRadius(20, 0, 20, 24)).toBe(12)
    expect(nestedRadius(16, 20, 20, 6)).toBe(3)
    expect(nestedRadius(16, -5, 12)).toBe(16)
  })
  it('各圆角风格生成全部 CSS 变量且满足内圆角不超过父子几何限制', () => {
    for (const st of ['compact', 'standard', 'rounded'] as const) {
      const { vars, rows } = computeRadiusPlan(st)
      expect(Object.keys(vars).length).toBeGreaterThanOrEqual(14)
      for (const row of rows) {
        expect(row.rNew).toBeGreaterThanOrEqual(0)
        expect(row.d).toBeCloseTo(row.border + row.pad, 2)
        if (typeof row.shortSide === 'number') expect(row.rNew).toBeLessThanOrEqual(row.shortSide / 2)
      }
    }
    const def = computeRadiusPlan('rounded')
    const map: Record<string, number> = {}
    def.rows.forEach((r) => { map[r.key] = r.rNew })
    expect(map['shell-item']).toBe(8) // 12 -> 8
    expect(map['dialog-guide']).toBe(9.67) // 12 -> 9.67
    expect(map['dialog-subitem']).toBe(5.23) // 8 -> 5.23
    expect(map['card-inset']).toBe(7.33) // 12 -> 7.33
    expect(map['tabs']).toBe(8) // d=4 <= 0.5R -> R-d = 8
  })
})
