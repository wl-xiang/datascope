/**
 * Nested radius rules (Chrome 84 compatible, pure CSS custom properties):
 * Given parent outer radius R, child standalone radius B, and distance d between the two outer edges
 * along a straight side (d = parent border width + parent inner padding, border counted once):
 * - d <= 0.5R:         r = R - d
 * - 0.5R < d <= 1.25R: r = 0.5R
 * - 1.25R < d < 2R:    r linearly interpolates from 0.5R to B
 * - d >= 2R:           r = B
 * Then clamp r to [0, shortSide / 2] (and never above R when child is inset).
 * Independent capsules (rounded-full), circle avatars and non-equidistant corners keep their shape.
 */
export type RadiusStyle = 'compact' | 'standard' | 'rounded'

export function nestedRadius(R: number, d: number, B: number, shortSide?: number): number {
  const rad = Math.max(0, R)
  const dist = Math.max(0, d)
  const base = Math.max(0, B)
  let r: number
  if (dist <= 0.5 * rad) {
    r = rad - dist
  } else if (dist <= 1.25 * rad) {
    r = 0.5 * rad
  } else if (dist < 2 * rad) {
    const t = (dist - 1.25 * rad) / (0.75 * rad)
    r = 0.5 * rad + (base - 0.5 * rad) * t
  } else {
    r = base
  }
  r = Math.max(0, r)
  if (shortSide !== undefined) {
    r = Math.min(r, Math.max(0, shortSide / 2))
  }
  return Math.round(r * 100) / 100
}

export function radiusBranch(R: number, d: number): string {
  const rad = Math.max(0, R)
  const dist = Math.max(0, d)
  if (dist <= 0.5 * rad) return 'd ≤ 0.5R（同心共用圆心 R−d）'
  if (dist <= 1.25 * rad) return '0.5R < d ≤ 1.25R（保持 0.5R）'
  if (dist < 2 * rad) return '1.25R < d < 2R（0.5R→B 线性过渡）'
  return 'd ≥ 2R（保持独立圆角 B）'
}

export interface RadiusAuditRow {
  key: string
  where: string
  pair: string
  R: number
  border: number
  pad: number
  d: number
  B: number
  shortSide: number | '自适应'
  rOld: number
  rNew: number
  branch: string
  cssVar: string
}

interface StyleBase {
  shellR: number
  dialogR: number
  cardR: number
  radiusVar: number // drives rounded-lg/md/sm
}

export function styleBase(style: RadiusStyle): StyleBase {
  switch (style) {
    case 'compact':
      return { shellR: 10, dialogR: 12, cardR: 10, radiusVar: 10 }
    case 'standard':
      return { shellR: 14, dialogR: 16, cardR: 12, radiusVar: 12 }
    default:
      return { shellR: 16, dialogR: 16, cardR: 12, radiusVar: 12 }
  }
}

export function computeRadiusPlan(style: RadiusStyle): { vars: Record<string, string>; rows: RadiusAuditRow[] } {
  const { shellR, dialogR, cardR, radiusVar } = styleBase(style)
  const bCtrl = radiusVar - 4 // rounded-md
  const bCard = radiusVar // rounded-lg
  const bSmall = radiusVar - 6 // rounded-sm

  const rShellBtn = nestedRadius(shellR, 1 + 11, bCtrl, 32)
  const rShellLogo = nestedRadius(shellR, 1 + 11, bCard, 32)
  const rShellItem = nestedRadius(shellR, 1 + 8, bCard, 36)
  const rMenuItem = nestedRadius(radiusVar, 1 + 4, bSmall, 32)
  const rDialogCard = nestedRadius(dialogR, 1 + 24, bCard, 36)
  const rDialogSubitem = nestedRadius(rDialogCard, 1 + 12, bCtrl, 48)
  const rDialogCtrl = nestedRadius(dialogR, 1 + 24, bCtrl, 32)
  const rFilterEmpty = nestedRadius(cardR, 1 + 12, bCtrl, 36)
  const rCardInset = nestedRadius(cardR, 1 + 16, bCard, 96)
  const rCardInset2 = nestedRadius(rCardInset, 1 + 16, bCtrl, 40)
  const rTabsTrigger = nestedRadius(radiusVar, 0 + 4, bCtrl, 32)

  const vars: Record<string, string> = {
    '--radius': `${radiusVar}px`,
    '--r-shell': `${shellR}px`,
    '--r-dialog': `${dialogR}px`,
    '--r-card': `${cardR}px`,
    '--r-shell-btn': `${rShellBtn}px`,
    '--r-shell-logo': `${rShellLogo}px`,
    '--r-shell-item': `${rShellItem}px`,
    '--r-menu-item': `${rMenuItem}px`,
    '--r-dialog-card': `${rDialogCard}px`,
    '--r-dialog-subitem': `${rDialogSubitem}px`,
    '--r-dialog-ctrl': `${rDialogCtrl}px`,
    '--r-filter-empty': `${rFilterEmpty}px`,
    '--r-card-inset': `${rCardInset}px`,
    '--r-card-inset2': `${rCardInset2}px`,
    '--r-tabs-list': `${radiusVar}px`,
    '--r-tabs-trigger': `${rTabsTrigger}px`,
  }

  const row = (
    key: string, where: string, pair: string,
    R: number, border: number, pad: number, B: number,
    shortSide: number | string, rOld: number, cssVar: string,
  ): RadiusAuditRow => {
    const d = Math.round((border + pad) * 100) / 100
    const rNew = nestedRadius(R, d, B, typeof shortSide === 'number' ? shortSide : undefined)
    return { key, where, pair, R, border, pad, d, B, shortSide: shortSide as number, rOld, rNew, branch: radiusBranch(R, d), cssVar }
  }

  const rows: RadiusAuditRow[] = [
    row('shell-btn', '顶栏悬浮圆角栏 → 右侧图标/管理按钮(h-8)', '顶栏栏体 / 工具按钮', shellR, 1, 11, bCtrl, 32, 8, '--r-shell-btn'),
    row('shell-logo', '顶栏悬浮圆角栏 → 左侧 Logo 方块(h-8 w-8)', '顶栏栏体 / Logo 方块', shellR, 1, 11, bCard, 32, 12, '--r-shell-logo'),
    row('shell-item', '侧边栏圆角面板(px-2 滚动区) → 连接根节点按钮', '侧栏面板 / 连接根节点', shellR, 1, 8, bCard, 36, 12, '--r-shell-item'),
    row('shell-empty', '侧边栏圆角面板(px-2 滚动区) → 空连接虚线提示卡', '侧栏面板 / 空态提示卡', shellR, 1, 8, bCard, 96, 12, '--r-shell-item'),
    row('menu-item', '下拉浮层(SelectContent / DropdownMenuContent, p-1) → 选项菜单项', '下拉浮层 / 选项菜单项', radiusVar, 1, 4, bSmall, 32, 6, '--r-menu-item'),
    row('dialog-guide', '数据源弹窗 → 数据库类型黄色引导提示框(全宽)', '弹窗外壳 / 黄色引导框', dialogR, 1, 24, bCard, '自适应(短边≥100)', 12, '--r-dialog-card'),
    row('dialog-options', '弹窗 → 参数容器/只读开关条/导入拖拽框/导入汇总条/导入预览框/详情JSON块', '弹窗外壳 / 信息卡片块', dialogR, 1, 24, bCard, 36, 12, '--r-dialog-card'),
    row('dialog-subitem', '驱动参数容器(ds-driver-options, p-3) → 内部布尔开关参数卡', '参数容器 / 开关参数卡', rDialogCard, 1, 12, bCtrl, 48, 8, '--r-dialog-subitem'),
    row('dialog-ctrl', '弹窗 → 导出选项卡 / 审计详情值块 / 设置弹窗选项卡', '弹窗外壳 / 控件圆角子块', dialogR, 1, 24, bCtrl, 32, 8, '--r-dialog-ctrl'),
    row('filter-empty', '筛选面板(ds-filter-panel, p-3) → 空筛选条件虚线提示框', '筛选面板 / 空态虚线框', cardR, 1, 12, bCtrl, 36, 8, '--r-filter-empty'),
    row('card-inset', '数据源详情卡(ds-detail, p-4) → 连接信息参数卡', '详情卡片 / 参数信息卡', cardR, 1, 16, bCard, 96, 12, '--r-card-inset'),
    row('card-inset2', '连接信息参数卡 → 内部 JSON 配置预览块(pre)', '参数信息卡 / JSON 预览块', rCardInset, 1, 16, bCtrl, 40, 8, '--r-card-inset2'),
    row('tabs', '分段选项卡条(TabsList, 无描边, p-1) → 选项卡按钮', 'TabsList / TabsTrigger', radiusVar, 0, 4, bCtrl, 32, 8, '--r-tabs-trigger'),
  ]

  return { vars, rows }
}
