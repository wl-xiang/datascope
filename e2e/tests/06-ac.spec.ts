import { test, expect, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { DS_NAME, PG, login, loginAdmin, logout, ensureUser, openTable } from './helpers'

test.describe.configure({ mode: 'serial' })

const H = { 'X-Requested-With': 'datascope' }

async function mainDsId(page: Page): Promise<string> {
  const res = await page.request.get('/api/datasources', { headers: H })
  const items = (await res.json()).data.items
  const ds = items.find((d: any) => d.name === DS_NAME)
  expect(ds).toBeTruthy()
  return ds.id
}

async function putPref(page: Page, dsId: string, body: Record<string, any>) {
  const res = await page.request.put(`/api/ui/preferences/${dsId}/public/t_orders`, { headers: H, data: body })
  expect(res.ok(), await res.text()).toBeTruthy()
}

test.describe('验收项：控制台、导出权限、默认排序、多连接与侧边栏状态', () => {
  test('页面运行期控制台无报错、无外链网络请求（AC-06 / AC-09）', async ({ page }) => {
    const consoleErrors: string[] = []
    const external: string[] = []
    page.on('console', (m) => {
      if (m.type() !== 'error') return
      const text = m.text()
      // 未登录时探测 /api/me 的 401 会由浏览器打印一条资源加载错误，属预期
      if (text.includes('401') || text.includes('/api/me')) return
      consoleErrors.push(text)
    })
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message))
    page.on('request', (r) => {
      const u = r.url()
      if (u.startsWith('data:') || u.startsWith('blob:')) return
      const base = page.url().split('#')[0].replace(/\/$/, '')
      if (!u.startsWith('http://127.0.0.1') && !u.startsWith('http://localhost')) external.push(u)
    })

    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await page.getByTestId('btn-admin').click()
    await expect(page.getByTestId('admin-page')).toBeVisible()
    for (const tab of ['users', 'datasources', 'perms', 'audit'] as const) {
      await page.getByTestId(`admin-tab-${tab}`).click()
      await page.waitForTimeout(250)
    }
    await page.getByTestId('admin-back').click()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await page.waitForTimeout(300)

    // 产物无外链资源（静态兜底检查）
    const html = await (await page.request.get('/')).text()
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/i)
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i)
    expect(html).not.toContain('oklch(')

    expect(external, '不应存在外网请求').toEqual([])
    expect(consoleErrors, '控制台不应出现错误').toEqual([])
  })

  test('导出权限：未授予可导出时按钮置灰且接口 403；授权后立即可导出（AC-16）', async ({ page }) => {
    await loginAdmin(page)
    const uid = await ensureUser(page, 'e2e_ro', 'Readonly@123', '只读无导出')
    const dsId = await mainDsId(page)
    let res = await page.request.put('/api/admin/permissions', {
      headers: H, data: { entries: [{ user_id: uid, datasource_id: dsId, permission: 'read', can_export: false }] },
    })
    expect(res.ok()).toBeTruthy()
    await logout(page)

    await login(page, 'e2e_ro', 'Readonly@123')
    await openTable(page, DS_NAME, 'public', 't_orders')
    await expect(page.getByTestId('btn-export')).toBeDisabled()
    await expect(page.getByTestId('btn-export')).toHaveAttribute('title', /导出权限/)
    const expDenied = await page.request.get(`/api/datasources/${dsId}/tables/public/t_orders/export?filters=%5B%5D&sorts=%5B%5D&all_columns=0`, { headers: H })
    expect(expDenied.status()).toBe(403)
    expect((await expDenied.json()).error.code).toBe('export_forbidden')
    await logout(page)

    await loginAdmin(page)
    res = await page.request.put('/api/admin/permissions', {
      headers: H, data: { entries: [{ user_id: uid, datasource_id: dsId, permission: 'read', can_export: true }] },
    })
    expect(res.ok()).toBeTruthy()
    // 收回导出权限后立即生效（重新登录前旧会话也不能再用）
    await logout(page)
    await login(page, 'e2e_ro', 'Readonly@123')
    await openTable(page, DS_NAME, 'public', 't_orders')
    await expect(page.getByTestId('btn-export')).toBeEnabled()
    const expOk = await page.request.get(`/api/datasources/${dsId}/tables/public/t_orders/export?filters=%5B%5D&sorts=%5B%5D&all_columns=0`, { headers: H })
    expect(expOk.status()).toBe(200)
    expect(expOk.headers()['content-type']).toContain('text/csv')
    await logout(page)
  })

  test('默认排序失效回退与提示；不同用户偏好隔离（AC-11）', async ({ page }) => {
    await loginAdmin(page)
    const aliceId = await ensureUser(page, 'e2e_alice', 'Alice@5678', 'Alice', 'user')
    const dsId = await mainDsId(page)
    const permRes = await page.request.put('/api/admin/permissions', {
      headers: H, data: { entries: [{ user_id: aliceId, datasource_id: dsId, permission: 'read', can_export: true }] },
    })
    expect(permRes.ok(), await permRes.text()).toBeTruthy()

    // 写入一个合法默认排序后，直接在元数据库模拟列被删除后的失效偏好（PUT 接口本身会按白名单拦截非法列）
    await putPref(page, dsId, { default_sort_column: '', default_sort_dir: '' })
    const dbPath = process.env.DS_DB_PATH || '/tmp/ds-e2e/data/datascope.db'
    execFileSync('python3', ['-c', `import sqlite3
c = sqlite3.connect(${JSON.stringify(dbPath)})
c.execute("UPDATE table_preferences SET default_sort_column='deleted_col_xyz', default_sort_dir='desc' WHERE user_id=(SELECT id FROM users WHERE username='admin') AND datasource_id=? AND schema_name='public' AND table_name='t_orders'", (${JSON.stringify(dsId)},))
assert c.total_changes >= 1, 'pref row not found'
c.commit(); c.close()`], { stdio: 'pipe' })
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await expect(page.getByText('默认排序字段已失效')).toBeVisible()
    const q = await page.request.post(`/api/datasources/${dsId}/tables/public/t_orders/query`, {
      headers: H, data: { page: 1, page_size: 20, sorts: [], filters: [] },
    })
    const qd = (await q.json()).data
    expect(qd.default_sort_invalid).toBe(true)
    expect(qd.default_sort_applied).toBe(false)
    expect(qd.warnings.join('')).toContain('默认排序字段已失效')

    // 清空后设置合法默认排序 qty 降序
    await putPref(page, dsId, { default_sort_column: '', default_sort_dir: '' })
    await putPref(page, dsId, { default_sort_column: 'qty', default_sort_dir: 'desc' })
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await expect(page.getByTestId('default-sort-applied')).toBeVisible()
    await expect(page.getByTestId('cell-0-qty')).toHaveText('4')
    await logout(page)

    // 另一用户打开同一表不受管理员偏好影响
    await login(page, 'e2e_alice', 'Alice@5678')
    await openTable(page, DS_NAME, 'public', 't_orders')
    await expect(page.getByTestId('total-count')).toContainText('共 25 行')
    await expect(page.getByTestId('default-sort-applied')).toHaveCount(0)
    await expect(page.getByTestId('cell-0-id')).toHaveText(/^\d+$/)
    await logout(page)

    // 清理管理员默认排序
    await loginAdmin(page)
    await putPref(page, dsId, { default_sort_column: '', default_sort_dir: '' })
  })

  test('多连接切换与侧边栏折叠状态持久化；普通用户接口不泄露连接信息（AC-02 / AC-12）', async ({ page }) => {
    await loginAdmin(page)
    const list = (await (await page.request.get('/api/admin/datasources', { headers: H })).json()).data.items
    for (const d of list) {
      if (d.name === 'E2E第二库') {
        await page.request.delete(`/api/admin/datasources/${encodeURIComponent(d.id)}`, { headers: H })
      }
    }
    const create = await page.request.post('/api/admin/datasources', { headers: H, data: { name: 'E2E第二库', ...PG, options: {}, read_only: false, enabled: true } })
    expect(create.ok(), await create.text()).toBeTruthy()
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toBeVisible()
    await expect(page.getByTestId('conn-item-E2E第二库')).toBeVisible()
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toContainText(/\d+/)

    // 在连接 1 打开表后切换到连接 2，再切回连接 1 显示上次访问的表
    await openTable(page, DS_NAME, 'public', 't_orders')
    // 展开连接 2 并打开其表
    await openTable(page, 'E2E第二库', 'public', 't_e2e_del')
    await expect(page.getByTestId('breadcrumb')).toContainText('E2E第二库')
    // 切回连接 1（当前展开，点击切换 current_ds 并收起；主区仍显示该连接上次访问的表）
    await page.getByTestId(`conn-item-${DS_NAME}`).click()
    await expect(page.getByTestId('breadcrumb')).toContainText(DS_NAME)
    await expect(page.getByTestId('table-title')).toContainText(/t_orders|订单主表/)

    // 折叠侧边栏并刷新，状态应保持
    await page.getByTestId('btn-toggle-sidebar').click()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await page.waitForTimeout(700)
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '切换侧边栏' })).toHaveAttribute('title', '展开侧边栏')
    // 展开恢复
    await page.getByRole('button', { name: '切换侧边栏' }).click()
    await expect(page.getByTestId('sidebar')).toBeVisible()
    await page.waitForTimeout(700)

    // 普通用户 API 不返回主机/端口/账号/密码等连接信息
    await logout(page)
    await login(page, 'e2e_alice', 'Alice@5678')
    const dsList = await page.request.get('/api/datasources', { headers: H })
    const raw = await dsList.text()
    expect(raw).not.toContain(PG.host)
    expect(raw).not.toContain(String(PG.port))
    expect(raw).not.toContain(PG.username)
    expect(raw).not.toContain(PG.password)
    const parsed = JSON.parse(raw).data.items[0]
    expect(parsed.host).toBeUndefined()
    expect(parsed.password).toBeUndefined()
    await logout(page)

    await loginAdmin(page)
    const del = await page.request.delete(`/api/admin/datasources/${encodeURIComponent((await (await page.request.get('/api/admin/datasources', { headers: H })).json()).data.items.find((d: any) => d.name === 'E2E第二库').id)}`, { headers: H })
    expect(del.ok()).toBeTruthy()
  })
})
