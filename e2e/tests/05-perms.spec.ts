import { test, expect } from '@playwright/test'
import * as fs from 'fs'
import { DS_NAME, login, loginAdmin, openTable } from './helpers'

test.describe.configure({ mode: 'serial' })

test.describe('权限、敏感列与只读用户视角', () => {
  test('管理员始终可见敏感列原值与隐藏列', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_user')
    await expect(page.getByTestId('th-email')).toBeVisible()
    await expect(page.getByTestId('cell-0-phone')).toContainText('13800138000')
    await expect(page.getByTestId('cell-0-email')).toContainText('lisi@example.com')
  })

  test('只读用户：连接范围受限、掩码/隐藏生效、只读降级、导出掩码值且不含隐藏列', async ({ page }) => {
    await login(page, 'e2e_alice', 'Alice@5678')

    // 仅拥有被授权的数据源，且无管理后台入口
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toBeVisible()
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toContainText('只读')
    await expect(page.getByTestId('btn-admin')).toHaveCount(0)

    await openTable(page, DS_NAME, 'public', 't_user')
    await expect(page.getByTestId('badge-readonly')).toContainText('只读')
    await expect(page.getByTestId('row-edit-0')).toHaveCount(0)
    await expect(page.getByTestId('row-delete-0')).toHaveCount(0)
    await expect(page.getByTestId('row-check-0')).toHaveCount(0)
    await expect(page.getByTestId('total-count')).toContainText('共 5 行')

    // 隐藏列 email 不可见、不在列元数据中
    await expect(page.getByTestId('th-email')).toHaveCount(0)
    await expect(page.getByTestId('th-phone')).toBeVisible()
    // 掩码列显示脱敏值：11 位保留前 3 后 4，7 位全部掩码
    await expect(page.getByTestId('cell-0-phone')).toContainText('138****8000')
    await expect(page.getByTestId('cell-3-phone')).toContainText('*******')
    await expect(page.getByTestId('cell-4-phone')).toContainText('空')
    // 行数据中不包含隐藏列原值
    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain('lisi@example.com')
    expect(bodyText).not.toContain('13800138000')

    // 掩码列与隐藏列不能作为筛选字段
    await page.getByTestId('btn-filter').click()
    await page.getByTestId('filter-add').click()
    await page.getByTestId('filter-col-0').click()
    await expect(page.getByRole('option', { name: 'phone', exact: true })).toHaveCount(0)
    await expect(page.getByRole('option', { name: 'email', exact: true })).toHaveCount(0)
    await expect(page.getByRole('option', { name: 'name', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '取消', exact: true }).click()

    // 导出：拥有 can_export，导出全列仍不含隐藏列，掩码列导出掩码值
    await expect(page.getByTestId('btn-export')).toBeEnabled()
    await page.getByTestId('btn-export').click()
    await expect(page.getByTestId('export-dialog')).toBeVisible()
    await page.getByTestId('export-all-columns').check()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-confirm').click(),
    ])
    const p = await download.path()
    const content = fs.readFileSync(p as string, 'utf8').replace(/^\uFEFF/, '')
    const header = content.split('\r\n')[0]
    expect(header).toContain('phone')
    expect(header).not.toContain('email')
    expect(content).toContain('138****8000')
    expect(content).toContain('*******')
    expect(content).not.toContain('13800138000')
    expect(content).not.toContain('lisi@example.com')

    // 前端只读，但直接调用写接口也被服务端拒绝（403 write_forbidden）
    const dsRes = await page.request.get('/api/datasources', { headers: { 'X-Requested-With': 'datascope' } })
    const dsList = (await dsRes.json()).data.items
    expect(dsList.length).toBe(1)
    const dsId = dsList[0].id
    const q = await page.request.post(`/api/datasources/${dsId}/tables/public/t_user/query`, {
      headers: { 'X-Requested-With': 'datascope' }, data: { page: 1, page_size: 20, sorts: [], filters: [] },
    })
    expect(q.status()).toBe(200)
    const qd = (await q.json()).data
    expect(qd.columns.some((c: any) => c.name === 'email')).toBe(false)
    const phones = qd.rows.map((r: any) => r.phone)
    expect(phones).toContain('138****8000')
    expect(phones).not.toContain('13800138000')

    const w = await page.request.put(`/api/datasources/${dsId}/tables/public/t_user/rows`, {
      headers: { 'X-Requested-With': 'datascope' },
      data: { updates: [{ index: 0, row_index: 0, pk: { id: 1 }, changes: { name: '黑客' }, original: { name: '李四' } }], deletes: [] },
    })
    expect(w.status()).toBe(403)
    expect((await w.json()).error.code).toBe('write_forbidden')

    // 普通用户访问管理接口与 #/admin 均被拒绝/回到工作台
    const adm = await page.request.get('/api/admin/users', { headers: { 'X-Requested-With': 'datascope' } })
    expect(adm.status()).toBe(403)
    await page.goto('/#/admin')
    await expect(page.getByTestId('workbench')).toBeVisible()
    await expect(page.getByTestId('admin-page')).toHaveCount(0)
  })

  test('无授权用户：侧边栏为空且接口返回 404 不泄露数据源存在性', async ({ page }) => {
    await loginAdmin(page)
    const dsRes = await page.request.get('/api/datasources', { headers: { 'X-Requested-With': 'datascope' } })
    const dsId = (await dsRes.json()).data.items[0].id
    await page.getByTestId('user-menu').click()
    await page.getByTestId('menu-logout').click()
    await expect(page.getByTestId('login-username')).toBeVisible()

    await login(page, 'e2e_bob', 'Bob@12345')
    await expect(page.getByText('暂无可访问的数据源').first()).toBeVisible()
    await expect(page.getByTestId('btn-admin')).toHaveCount(0)

    const q = await page.request.post(`/api/datasources/${dsId}/tables/public/t_user/query`, {
      headers: { 'X-Requested-With': 'datascope' }, data: { page: 1, page_size: 20, sorts: [], filters: [] },
    })
    expect(q.status()).toBe(404)
    expect((await q.json()).error.code).toBe('datasource_not_found')
  })
})
