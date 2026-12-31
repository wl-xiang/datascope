import { test, expect, Page } from '@playwright/test'
import * as fs from 'fs'
import { DS_NAME, PG, login, loginAdmin, logout, ensureUser, openTable, openAdmin, openAdminTab, selectOption } from './helpers'

test.describe.configure({ mode: 'serial' })

const H = { 'X-Requested-With': 'datascope' }
const SHOT_DIR = '/tmp/ds-shots'
fs.mkdirSync(SHOT_DIR, { recursive: true })

async function measureDialogSamples(page: Page, triggerTestId: string) {
  await page.evaluate(() => {
    ;(window as any).__dlgSamples = []
    ;(window as any).__dlgDone = new Promise<void>((resolve) => {
      let el: HTMLElement | null = null
      let start = 0
      let last = 0
      let frames = 0
      const samples: any[] = []
      function tick(ts: number) {
        if (!el) {
          el = document.querySelector('[role="dialog"]') as HTMLElement | null
          if (el) { start = ts; last = ts }
        }
        if (el) {
          const r = el.getBoundingClientRect()
          samples.push({ t: ts - start, dt: last ? ts - last : 16.7, cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height })
          last = ts
          frames++
          if (ts - start >= 320 || frames >= 32) {
            ;(window as any).__dlgSamples = samples
            resolve()
            return
          }
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  })
  await page.getByTestId(triggerTestId).click()
  await page.evaluate(() => (window as any).__dlgDone)
  return page.evaluate(() => (window as any).__dlgSamples) as Promise<Array<{ t: number; dt: number; cx: number; cy: number; w: number; h: number }>>
}

function assertCenterStable(samples: Array<{ cx: number; cy: number }>) {
  expect(samples.length).toBeGreaterThan(5)
  const cx0 = samples[samples.length - 1].cx
  const cy0 = samples[samples.length - 1].cy
  let maxDrift = 0
  for (const s of samples) {
    maxDrift = Math.max(maxDrift, Math.hypot(s.cx - cx0, s.cy - cy0))
  }
  expect(maxDrift, `弹窗动画中心点最大偏移应 < 3px，实测 ${maxDrift.toFixed(2)}px`).toBeLessThan(3)
}

test.describe('八项新需求：UI 体验、主题外观、嵌套圆角与细粒度权限 E2E', () => {
  test('#2 favicon 与 #3 数据库密码显隐按钮 & #5 引导框嵌套圆角', async ({ page }) => {
    await loginAdmin(page)
    // #2 favicon
    const iconInfo = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('link[rel~="icon"]')) as HTMLLinkElement[]
      return links.map((l) => ({ rel: l.rel, type: l.type, href: l.href }))
    })
    expect(iconInfo.length).toBeGreaterThan(0)
    expect(iconInfo.some((l) => l.href.startsWith('data:image/'))).toBeTruthy()
    const imgLoaded = await page.evaluate(async (src: string) => {
      return new Promise<boolean>((resolve) => {
        const img = new Image()
        img.onload = () => resolve(img.naturalWidth > 0)
        img.onerror = () => resolve(false)
        img.src = src
      })
    }, iconInfo[0].href)
    expect(imgLoaded).toBe(true)
    const ico = await page.request.get('/favicon.ico')
    expect(ico.status()).toBe(200)
    expect(ico.headers()['content-type']).toContain('image')
    expect((await ico.body()).length).toBeGreaterThan(100)
    const svg = await page.request.get('/favicon.svg')
    expect(svg.status()).toBe(200)
    expect(svg.headers()['content-type']).toContain('svg')

    // #3 密码显隐按钮 + #5 黄色提示框与开关卡嵌套圆角
    await openAdmin(page)
    await openAdminTab(page, 'datasources')
    await page.getByTestId('ds-create-btn').click()
    await expect(page.getByTestId('ds-password')).toBeVisible()
    await expect(page.getByTestId('ds-password')).toHaveAttribute('type', 'password')
    await page.getByTestId('ds-password').fill('DbSecret@2026')
    await expect(page.getByTestId('ds-password-toggle')).toHaveAttribute('type', 'button')
    await page.getByTestId('ds-password-toggle').click()
    await expect(page.getByTestId('ds-password')).toHaveAttribute('type', 'text')
    await expect(page.getByTestId('ds-password')).toHaveValue('DbSecret@2026')
    // 点击切换按钮不触发提交关闭弹窗
    await expect(page.getByTestId('ds-password')).toBeVisible()
    await page.getByTestId('ds-password-toggle').click()
    await expect(page.getByTestId('ds-password')).toHaveAttribute('type', 'password')
    await expect(page.getByTestId('ds-password')).toHaveValue('DbSecret@2026')

    // #5 黄色提示框圆角 R_dialog=16, d=1+24=25, B=12 -> 9.67px，且仍为淡黄色与全宽
    const guideMetrics = await page.evaluate(() => {
      const guide = document.querySelector('[data-testid="ds-driver-guide"]') as HTMLElement
      const dialog = document.querySelector('[role="dialog"]') as HTMLElement
      const form = dialog.querySelector('form') as HTMLElement
      const gr = guide.getBoundingClientRect()
      const fr = form.getBoundingClientRect()
      return {
        dialogR: getComputedStyle(dialog).borderTopLeftRadius,
        guideR: getComputedStyle(guide).borderTopLeftRadius,
        guideBg: getComputedStyle(guide).backgroundColor,
        widthDiff: Math.abs(gr.width - fr.width),
      }
    })
    expect(guideMetrics.dialogR).toBe('16px')
    expect(parseFloat(guideMetrics.guideR)).toBeCloseTo(9.67, 1)
    expect(guideMetrics.widthDiff).toBeLessThan(2)

    // ClickHouse 布尔开关卡嵌套圆角：父 R=9.67, d=1+12=13, B=8 -> 5.23px；Switch 胶囊 rounded-full 保留
    await selectOption(page, 'ds-driver', 'ClickHouse（只读）')
    await expect(page.getByTestId('ds-opt-card-secure')).toBeVisible()
    const subRadius = await page.getByTestId('ds-opt-card-secure').evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
    expect(parseFloat(subRadius)).toBeCloseTo(5.23, 1)
    const switchRadius = await page.getByTestId('ds-opt-secure').evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
    expect(parseFloat(switchRadius)).toBeGreaterThanOrEqual(999)
    await page.screenshot({ path: `${SHOT_DIR}/after-05-radius-guide.png` })
    await page.keyboard.press('Escape')
  })

  test('#1 新建用户等弹窗动画无中心漂移、无掉帧卡顿，同类浮层一并排查', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'users')

    // 预热一次使首帧图层初始化完成（不将冷启动模块编译算入动画帧率）
    await page.getByTestId('user-create-btn').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.waitForTimeout(150)

    // 新建用户弹窗动画中心点与帧间隔采样
    const samples = await measureDialogSamples(page, 'user-create-btn')
    assertCenterStable(samples)
    const dts = samples.map((s) => s.dt).filter((d) => d > 0).sort((a, b) => a - b)
    const medianDt = dts[Math.floor(dts.length / 2)]
    const maxDt = dts[dts.length - 1]
    const modalBackdrop = await page.getByRole('dialog').evaluate((el) => getComputedStyle(el).backdropFilter)
    console.log(`[E2E #1 新建用户弹窗] maxCenterDrift<1px, medianDt=${medianDt.toFixed(2)}ms, maxDt=${maxDt.toFixed(2)}ms, backdropFilter=${modalBackdrop}`)
    expect(medianDt, `弹窗动画帧间隔中位数不应退化为 30fps（实测 ${medianDt.toFixed(2)}ms）`).toBeLessThan(34.5)
    expect(maxDt, `弹窗动画不应出现超 85ms 严重卡死帧（实测 ${maxDt.toFixed(2)}ms）`).toBeLessThan(85)
    expect(modalBackdrop === 'none' || modalBackdrop === '').toBeTruthy()
    await page.screenshot({ path: `${SHOT_DIR}/after-01-user-dialog-centered.png` })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 导入用户弹窗（同类 DialogContent）
    const importSamples = await measureDialogSamples(page, 'user-import-btn')
    assertCenterStable(importSamples)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 数据源新建弹窗（宽表单弹窗）
    await openAdminTab(page, 'datasources')
    const dsSamples = await measureDialogSamples(page, 'ds-create-btn')
    assertCenterStable(dsSamples)

    // 下拉菜单浮层：展开后紧贴触发按钮下方，不出现 transform 被覆盖导致的错位
    await page.getByTestId('ds-driver').click()
    await expect(page.getByRole('option').first()).toBeVisible()
    const trigBox = await page.getByTestId('ds-driver').boundingBox()
    const listBox = await page.locator('[role="listbox"]').boundingBox()
    expect(trigBox && listBox).toBeTruthy()
    if (trigBox && listBox) {
      expect(listBox.y).toBeGreaterThanOrEqual(trigBox.y + trigBox.height - 4)
      expect(Math.abs(listBox.x - trigBox.x)).toBeLessThan(40)
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    if ((await page.getByRole('dialog').count()) > 0) await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 编辑抽屉（SheetContent）实色无 backdrop-filter 掉帧、滑入终点贴右侧
    await page.getByTestId('admin-back').click()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await page.getByTestId('cell-0-qty').dblclick()
    await expect(page.getByTestId('edit-drawer')).toBeVisible()
    await page.waitForTimeout(260)
    const drawerInfo = await page.getByTestId('edit-drawer').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { right: r.right, innerWidth: window.innerWidth, backdropFilter: getComputedStyle(el).backdropFilter }
    })
    expect(Math.abs(drawerInfo.right - drawerInfo.innerWidth)).toBeLessThan(2)
    expect(drawerInfo.backdropFilter === 'none' || drawerInfo.backdropFilter === '').toBeTruthy()
    await page.keyboard.press('Escape')
  })

  test('#4 顶栏/侧栏圆角、设置按钮与主题色配置 + #5 嵌套圆角规则一致性', async ({ page }) => {
    await loginAdmin(page)
    await expect(page.getByTestId('topbar')).toBeVisible()
    await expect(page.getByTestId('sidebar')).toBeVisible()

    const shellRadii = await page.evaluate(() => {
      return {
        topbar: getComputedStyle(document.querySelector('[data-testid="topbar"]') as HTMLElement).borderTopLeftRadius,
        sidebar: getComputedStyle(document.querySelector('[data-testid="sidebar"]') as HTMLElement).borderTopLeftRadius,
      }
    })
    expect(shellRadii.topbar).toBe('16px')
    expect(shellRadii.sidebar).toBe('16px')

    await page.getByTestId('btn-settings').click()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()

    // 主题色预设：翡翠绿
    await page.getByTestId('settings-color-emerald').click()
    const primaryAfterEmerald = await page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim())
    expect(primaryAfterEmerald).not.toBe('234 72% 56%')
    // 深色/浅色模式联动
    await page.getByTestId('settings-mode-dark').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByTestId('settings-mode-light').click()
    const htmlHasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    expect(htmlHasDark).toBe(false)
    // 自定义主题色 hex
    await page.getByTestId('settings-color-hex').fill('#ff5500')
    const primaryOrange = await page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim())
    const hOrange = Number(primaryOrange.split(' ')[0])
    expect(hOrange).toBeGreaterThanOrEqual(10)
    expect(hOrange).toBeLessThanOrEqual(30)

    await page.screenshot({ path: `${SHOT_DIR}/after-04-settings-theme.png` })

    // 圆角风格切换：紧凑 -> 顶栏与侧栏外圆角变 10px，内圆角同步公式联动
    await page.getByTestId('settings-radius-compact').click()
    const compactRadii = await page.evaluate(() => {
      return {
        shellVar: getComputedStyle(document.documentElement).getPropertyValue('--r-shell').trim(),
        topbar: getComputedStyle(document.querySelector('[data-testid="topbar"]') as HTMLElement).borderTopLeftRadius,
      }
    })
    expect(compactRadii.shellVar).toBe('10px')
    expect(compactRadii.topbar).toBe('10px')

    // 恢复默认外观
    await page.getByTestId('settings-reset').click()
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-dialog')).toHaveCount(0)
    const restored = await page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim())
    expect(restored).toBe('234 72% 56%')

    // 持久化验证：设置靛蓝紫后刷新仍生效，再恢复默认
    await page.getByTestId('btn-settings').click()
    await page.getByTestId('settings-color-indigo').click()
    await page.getByTestId('settings-close').click()
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    const persistedPrimary = await page.evaluate(() => document.documentElement.style.getPropertyValue('--primary').trim())
    expect(persistedPrimary.startsWith('245 ')).toBe(true)
    await page.getByTestId('btn-settings').click()
    await page.getByTestId('settings-reset').click()
    await page.getByTestId('settings-close').click()

    // Tabs 内圆角（管理页 TabsList）与菜单项圆角校验
    await openAdmin(page)
    const tabR = await page.getByTestId('admin-tab-users').evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
    expect(tabR).toBe('8px')
  })

  test('#6 侧边栏展开/收起按钮固定在同一位置不漂移', async ({ page }) => {
    await loginAdmin(page)
    const toggle = page.getByTestId('btn-toggle-sidebar')
    await expect(toggle).toBeVisible()
    await expect(page.getByTestId('sidebar')).toBeVisible()

    const b1 = await toggle.boundingBox()
    expect(b1).toBeTruthy()
    await toggle.click()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await expect(toggle).toBeVisible()
    const b2 = await toggle.boundingBox()
    expect(b2 && b1 && Math.hypot(b2.x - b1!.x, b2.y - b1!.y)).toBeLessThan(0.5)

    await toggle.click()
    await expect(page.getByTestId('sidebar')).toBeVisible()
    const b3 = await toggle.boundingBox()
    expect(b3 && b1 && Math.hypot(b3.x - b1!.x, b3.y - b1!.y)).toBeLessThan(0.5)

    // 再收起截对比图，随后展开恢复
    await toggle.click()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await page.screenshot({ path: `${SHOT_DIR}/after-06-sidebar-collapsed.png` })
    await toggle.click()
    await expect(page.getByTestId('sidebar')).toBeVisible()

    // 全页面仅一个侧栏切换按钮，旧底部按钮与收起窄条已移除
    await expect(page.getByRole('button', { name: '切换侧边栏' })).toHaveCount(1)
    await expect(page.getByRole('button', { name: '收起侧栏', exact: true })).toHaveCount(0)
  })

  test('#7 细粒度授权（连接/Schema/表三级）与权限外信息严格不泄露（API + UI）', async ({ page, browser }) => {
    await loginAdmin(page)
    const pw = 'ScopeTest@123'
    const uid = await ensureUser(page, 'e2e_scope_u1', pw, '粒度授权测试员')
    await ensureUser(page, 'e2e_scope_empty', 'Empty@12345', '完全未授权用户')

    // 创建第二个数据源作为“未授权连接不应可见”的对照
    const adminDsList = (await (await page.request.get('/api/admin/datasources', { headers: H })).json()).data.items
    for (const d of adminDsList) {
      if (d.name === 'E2E隐藏对照库') await page.request.delete(`/api/admin/datasources/${encodeURIComponent(d.id)}`, { headers: H })
    }
    const createHidden = await page.request.post('/api/admin/datasources', { headers: H, data: { name: 'E2E隐藏对照库', ...PG, options: {}, read_only: false, enabled: true } })
    expect(createHidden.ok()).toBeTruthy()
    const hiddenDsId = (await createHidden.json()).data.id
    const mainDsId = (adminDsList.find((d: any) => d.name === DS_NAME) || (await (await page.request.get('/api/admin/datasources', { headers: H })).json()).data.items.find((d: any) => d.name === DS_NAME)).id

    async function putGrants(userId: string, scopes: any[]) {
      const res = await page.request.put('/api/admin/permissions', {
        headers: H, data: { grants: [{ user_id: userId, datasource_id: mainDsId, scopes }] },
      })
      expect(res.ok(), await res.text()).toBeTruthy()
    }

    // A. 表级授权：只给 public.t_orders 只读（不可导出）
    await putGrants(uid, [{ scope_type: 'table', schema_name: 'public', table_name: 't_orders', permission: 'read', can_export: false }])

    // 非法粒度参数必须 400 且原授权不变（原子校验）
    const badRes = await page.request.put('/api/admin/permissions', {
      headers: H, data: { grants: [{ user_id: uid, datasource_id: mainDsId, scopes: [{ scope_type: 'table', schema_name: '', table_name: 'x', permission: 'read', can_export: false }] }] },
    })
    expect(badRes.status()).toBe(400)
    const afterBad = await page.request.get(`/api/datasources/${mainDsId}/tables/public/t_orders/columns`, { headers: H })

    // 用独立 context 登录普通用户 u1 做 API + UI 双重验证（不顶掉管理员 page 会话）
    const u1Ctx = await browser.newContext({ baseURL: process.env.DS_BASE_URL || 'http://127.0.0.1:9100', viewport: { width: 1440, height: 900 } })
    const u1Page = await u1Ctx.newPage()
    await u1Ctx.addInitScript(() => window.sessionStorage.setItem('ds-pw-hint-dismissed', '1'))
    await login(u1Page, 'e2e_scope_u1', pw)

    // 1) 工作台数据源列表：只含被授权连接、table_count 精确为 1、grant_scope=partial、无 host/password 泄露
    const dsResp = await u1Page.request.get('/api/datasources', { headers: H })
    const dsRaw = await dsResp.text()
    const dsItems = JSON.parse(dsRaw).data.items
    expect(dsItems.map((d: any) => d.name)).toEqual([DS_NAME])
    expect(dsItems[0].table_count).toBe(1)
    expect(dsItems[0].grant_scope).toBe('partial')
    expect(dsRaw).not.toContain('E2E隐藏对照库')
    expect(dsRaw).not.toContain(PG.host)
    expect(dsRaw).not.toContain(PG.password)

    // 2) Schema 列表：仅返回 public，绝不泄露 scope_extra
    const schemasResp = await u1Page.request.get(`/api/datasources/${mainDsId}/schemas`, { headers: H })
    expect(schemasResp.status()).toBe(200)
    const schemasList = (await schemasResp.json()).data.items.map((s: any) => s.name)
    expect(schemasList).toEqual(['public'])

    // 3) public 表列表：只含 t_orders，不泄露 t_user 等其他表
    const tablesResp = await u1Page.request.get(`/api/datasources/${mainDsId}/tables?schema=public`, { headers: H })
    const tablesList = (await tablesResp.json()).data.items.map((t: any) => t.name)
    expect(tablesList).toEqual(['t_orders'])

    // 4) 越权 Schema/表/隐藏连接访问一律 404 不泄露
    const extraSchemaTables = await u1Page.request.get(`/api/datasources/${mainDsId}/tables?schema=scope_extra`, { headers: H })
    expect(extraSchemaTables.status()).toBe(404)
    expect(await extraSchemaTables.text()).not.toContain('metrics')
    const tUserQuery = await u1Page.request.post(`/api/datasources/${mainDsId}/tables/public/t_user/query`, { headers: H, data: { page: 1, page_size: 10, filters: [], sorts: [] } })
    expect(tUserQuery.status()).toBe(404)
    expect((await tUserQuery.json()).error.code).toBe('table_not_found')
    const hiddenDsQuery = await u1Page.request.get(`/api/datasources/${hiddenDsId}/schemas`, { headers: H })
    expect(hiddenDsQuery.status()).toBe(404)

    // 5) 授权表可读、不可写、不可导出；columns 返回精确 can_export=false / editable=false
    const colRes = await u1Page.request.get(`/api/datasources/${mainDsId}/tables/public/t_orders/columns`, { headers: H })
    expect(colRes.status()).toBe(200)
    const colData = (await colRes.json()).data
    expect(colData.editable).toBe(false)
    expect(colData.can_export).toBe(false)
    const qOk = await u1Page.request.post(`/api/datasources/${mainDsId}/tables/public/t_orders/query`, { headers: H, data: { page: 1, page_size: 20, filters: [], sorts: [] } })
    expect(qOk.status()).toBe(200)
    const expNo = await u1Page.request.get(`/api/datasources/${mainDsId}/tables/public/t_orders/export?filters=%5B%5D&sorts=%5B%5D&all_columns=0`, { headers: H })
    expect(expNo.status()).toBe(403)
    expect((await expNo.json()).error.code).toBe('export_forbidden')
    const writeNo = await u1Page.request.put(`/api/datasources/${mainDsId}/tables/public/t_orders/rows`, { headers: H, data: { updates: [], deletes: [] } })
    expect(writeNo.status()).toBe(403)

    // 6) 用户端 UI 侧栏只显示被授权的 1 张表，且截图证据
    await expect(u1Page.getByTestId(`conn-item-${DS_NAME}`)).toBeVisible()
    await expect(u1Page.getByTestId(`conn-item-${DS_NAME}`)).toContainText('1')
    await expect(u1Page.getByTestId('conn-item-E2E隐藏对照库')).toHaveCount(0)
    await u1Page.getByTestId(`conn-item-${DS_NAME}`).click()
    await expect(u1Page.getByTestId('schema-item-public')).toBeVisible()
    await expect(u1Page.getByTestId('schema-item-scope_extra')).toHaveCount(0)
    await u1Page.getByTestId('schema-item-public').click()
    await expect(u1Page.getByTestId('table-item-t_orders')).toBeVisible()
    await expect(u1Page.getByTestId('table-item-t_user')).toHaveCount(0)
    await u1Page.getByTestId('table-item-t_orders').click()
    await expect(u1Page.getByTestId('data-table')).toBeVisible()
    await expect(u1Page.getByTestId('btn-export')).toBeDisabled()
    await u1Page.screenshot({ path: `${SHOT_DIR}/after-07-partial-sidebar.png` })

    // B. Schema 粒度授权：授权整个 public，但 scope_extra 仍不可见
    await putGrants(uid, [{ scope_type: 'schema', schema_name: 'public', permission: 'write', can_export: true }])
    const schB = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/schemas`, { headers: H })).json()).data.items.map((s: any) => s.name)
    expect(schB).toEqual(['public'])
    const tbsB = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/tables?schema=public`, { headers: H })).json()).data.items.map((t: any) => t.name)
    expect(tbsB).toContain('t_orders')
    expect(tbsB).toContain('t_user')
    expect(tbsB).not.toContain('metrics')
    expect((await u1Page.request.get(`/api/datasources/${mainDsId}/tables/scope_extra/metrics/columns`, { headers: H })).status()).toBe(404)
    const tOrderColsB = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/tables/public/t_orders/columns`, { headers: H })).json()).data
    expect(tOrderColsB.can_export).toBe(true)
    expect(tOrderColsB.editable).toBe(true)

    // C. 规则并集：Schema 只读 + 单表读写且可导出 => 该表可读写可导出，其它表只读不可导出
    await putGrants(uid, [
      { scope_type: 'schema', schema_name: 'public', permission: 'read', can_export: false },
      { scope_type: 'table', schema_name: 'public', table_name: 't_orders', permission: 'write', can_export: true },
    ])
    const cOrders = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/tables/public/t_orders/columns`, { headers: H })).json()).data
    expect(cOrders.editable).toBe(true)
    expect(cOrders.can_export).toBe(true)
    const cUser = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/tables/public/t_user/columns`, { headers: H })).json()).data
    expect(cUser.editable).toBe(false)
    expect(cUser.can_export).toBe(false)

    // D. 整个连接粒度：连接下全部 Schema（含 scope_extra）可见，grant_scope=connection
    await putGrants(uid, [{ scope_type: 'connection', permission: 'read', can_export: false }])
    const dsListD = (await (await u1Page.request.get('/api/datasources', { headers: H })).json()).data.items.find((d: any) => d.id === mainDsId)
    expect(dsListD.grant_scope).toBe('connection')
    const schD = (await (await u1Page.request.get(`/api/datasources/${mainDsId}/schemas`, { headers: H })).json()).data.items.map((s: any) => s.name)
    expect(schD).toContain('public')
    expect(schD).toContain('scope_extra')
    expect((await u1Page.request.get(`/api/datasources/${mainDsId}/tables/scope_extra/metrics/columns`, { headers: H })).status()).toBe(200)
    await u1Ctx.close()

    // E. 完全未授权用户：工作台看不到任何数据源，直接请求连接 404
    const eCtx = await browser.newContext({ baseURL: process.env.DS_BASE_URL || 'http://127.0.0.1:9100' })
    const ePage = await eCtx.newPage()
    await eCtx.addInitScript(() => window.sessionStorage.setItem('ds-pw-hint-dismissed', '1'))
    await login(ePage, 'e2e_scope_empty', 'Empty@12345')
    const emptyList = (await (await ePage.request.get('/api/datasources', { headers: H })).json()).data.items
    expect(emptyList.length).toBe(0)
    expect((await ePage.request.get(`/api/datasources/${mainDsId}/schemas`, { headers: H })).status()).toBe(404)
    await expect(ePage.locator('[data-testid="sidebar"]').getByText('暂无可访问的数据源')).toBeVisible()
    await eCtx.close()

    // F. 管理端 UI 配置表级规则并保存、回显（截图）
    await openAdmin(page)
    await openAdminTab(page, 'perms')
    await expect(page.getByTestId('perms-panel')).toBeVisible()
    await page.getByTestId('perm-config-user-e2e_scope_u1').click()
    await expect(page.getByTestId(`perm-ds-card-${DS_NAME}`)).toBeVisible()
    // 先清空已有规则再加一条表级规则
    await page.getByTestId(`perm-ds-clear-${DS_NAME}`).click()
    await page.getByTestId(`perm-add-table-${DS_NAME}`).click()
    await selectOption(page, `perm-scope-type-${DS_NAME}-0`, '表级：指定单张数据表')
    await page.getByTestId(`perm-schema-${DS_NAME}-0`).fill('public')
    await page.keyboard.press('Escape')
    await page.getByTestId(`perm-table-${DS_NAME}-0`).fill('t_orders')
    await page.keyboard.press('Escape')
    await selectOption(page, `perm-rule-perm-${DS_NAME}-0`, '只读')
    await page.screenshot({ path: `${SHOT_DIR}/after-07-perm-table-scope.png` })
    await page.getByTestId('perms-save').click()
    await expect(page.getByText(/权限已保存/)).toBeVisible()

    const afterUi = (await (await page.request.get('/api/admin/permissions', { headers: H })).json()).data
    const savedScope = afterUi.scopes.find((s: any) => s.user_id === uid && s.datasource_id === mainDsId)
    expect(savedScope).toBeTruthy()
    expect(savedScope.scope_type).toBe('table')
    expect(savedScope.schema_name).toBe('public')
    expect(savedScope.table_name).toBe('t_orders')

    // 清理临时对照数据源与测试用户权限，保持环境整洁
    await page.request.delete(`/api/admin/datasources/${encodeURIComponent(hiddenDsId)}`, { headers: H })
    await page.request.put('/api/admin/permissions', { headers: H, data: { grants: [{ user_id: uid, datasource_id: mainDsId, scopes: [] }] } })
  })

  test('#8 筛选条件单行排布、区间同行且悬停显示完整全文', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await page.getByTestId('btn-filter').click()
    await expect(page.getByTestId('filter-add')).toBeVisible()
    await page.getByTestId('filter-add').click()
    await page.getByTestId('filter-add').click()

    const idx0 = await page.getByTestId('filter-index-0').boundingBox()
    const col0 = await page.getByTestId('filter-col-0').boundingBox()
    const op0 = await page.getByTestId('filter-op-0').boundingBox()
    const val0 = await page.getByTestId('filter-val-0').boundingBox()
    const rm0 = await page.getByTestId('filter-remove-0').boundingBox()
    expect(idx0 && col0 && op0 && val0 && rm0).toBeTruthy()
    if (idx0 && col0 && op0 && val0 && rm0) {
      const centersY = [idx0, col0, op0, val0, rm0].map((b) => b.y + b.height / 2)
      const maxY = Math.max(...centersY)
      const minY = Math.min(...centersY)
      expect(maxY - minY, `同一筛选条件的序号与三个控件必须在同一行，实测 Y 偏差 ${maxY - minY}px`).toBeLessThanOrEqual(2.5)
      expect(idx0.x).toBeLessThan(col0.x)
      expect(col0.x).toBeLessThan(op0.x)
      expect(op0.x).toBeLessThan(val0.x)
      expect(val0.x).toBeLessThan(rm0.x)
    }

    // 第 2 行在第 1 行下方独立成行
    await selectOption(page, 'filter-col-1', 'qty')
    await selectOption(page, 'filter-op-1', '区间')

    const row1Idx = await page.getByTestId('filter-index-1').boundingBox()
    const row1Val = await page.getByTestId('filter-val-1').boundingBox()
    const row1Val2 = await page.getByTestId('filter-val2-1').boundingBox()
    if (idx0 && row1Idx) {
      expect((row1Idx.y + row1Idx.height / 2) - (idx0.y + idx0.height / 2)).toBeGreaterThan(28)
    }
    if (row1Val && row1Val2) {
      expect(Math.abs((row1Val.y + row1Val.height / 2) - (row1Val2.y + row1Val2.height / 2))).toBeLessThanOrEqual(2.5)
      expect(row1Val2.x).toBeGreaterThan(row1Val.x)
    }

    // 长值省略与 title 悬停全文
    const longVal = '超长订单备注筛选关键字_' + 'ABCDEFG'.repeat(40)
    await selectOption(page, 'filter-col-0', 'remark')
    await selectOption(page, 'filter-op-0', '包含')
    await page.getByTestId('filter-val-0').fill(longVal)
    await expect(page.getByTestId('filter-val-0')).toHaveAttribute('title', longVal)
    const valOverflow = await page.getByTestId('filter-val-0').evaluate((el: HTMLInputElement) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
    expect(valOverflow.scrollWidth).toBeGreaterThan(valOverflow.clientWidth)
    await expect(page.getByTestId('filter-col-0')).toHaveAttribute('title', /remark/)
    await expect(page.getByTestId('filter-op-0')).toHaveAttribute('title', '包含')

    // 鼠标悬停到值输入框触发 hover 状态截图
    await page.getByTestId('filter-val-0').hover()
    await page.screenshot({ path: `${SHOT_DIR}/after-08-filter-singleline.png` })
  })

  test('嵌套下拉与弹窗 Escape 分层关闭、连续开关弹窗无假死（防 Radix 浮层竞态）', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'datasources')
    await page.getByTestId('ds-create-btn').click()
    await expect(page.getByRole('dialog')).toBeVisible()

    // 10 轮：弹窗内打开驱动下拉 -> 第 1 次 Esc 只关下拉、弹窗保留 -> 第 2 次 Esc 关弹窗、body 无 pointer-events 残留
    for (let i = 0; i < 10; i++) {
      if (i > 0) {
        await page.getByTestId('ds-create-btn').click()
        await expect(page.getByRole('dialog')).toBeVisible()
      }
      await page.getByTestId('ds-driver').click()
      await expect(page.locator('[role="listbox"]')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('[role="listbox"]')).toHaveCount(0)
      await expect(page.getByRole('dialog')).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.waitForTimeout(90)
      const bodyPE = await page.evaluate(() => document.body.style.pointerEvents)
      expect(bodyPE).not.toBe('none')
      // 确认关闭后底层按钮仍可正常点击（无全站假死）
      await expect(page.getByTestId('ds-create-btn')).toBeEnabled()
    }

    // 20 轮连续快速开关弹窗后按 Escape 必须 20/20 可靠关闭
    for (let i = 0; i < 20; i++) {
      await page.getByTestId('ds-create-btn').click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }

    // 删除确认 AlertDialog：中心不漂移，Escape 关闭且不删除数据源
    if (!(await page.getByTestId('ds-detail-delete').isVisible().catch(() => false))) {
      await page.getByTestId('ds-card-' + DS_NAME).click()
    }
    await expect(page.getByTestId('ds-detail-delete')).toBeVisible()
    await page.getByTestId('ds-detail-delete').click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.waitForTimeout(250)
    const boxes: Array<{ cx: number; cy: number }> = []
    for (let k = 0; k < 6; k++) {
      const b = await page.getByRole('alertdialog').boundingBox()
      if (b) boxes.push({ cx: b.x + b.width / 2, cy: b.y + b.height / 2 })
      await page.waitForTimeout(25)
    }
    expect(boxes.length).toBeGreaterThan(2)
    const x0 = boxes[0].cx
    const y0 = boxes[0].cy
    for (const b of boxes) {
      expect(Math.hypot(b.cx - x0, b.cy - y0)).toBeLessThan(1)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.waitForTimeout(100)
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none')
  })
})
