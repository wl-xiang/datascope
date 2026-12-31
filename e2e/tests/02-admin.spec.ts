import { test, expect } from '@playwright/test'
import { DS_NAME, PG, loginAdmin, ensureUser, openAdmin, openAdminTab, selectOption } from './helpers'

test.describe.configure({ mode: 'serial' })

test.describe('管理员后台', () => {
  test('用户管理：创建、编辑显示名、重置密码、启用/禁用', async ({ page }) => {
    await loginAdmin(page)
    await ensureUser(page, 'e2e_alice', 'Alice@5678', '爱丽丝')
    await ensureUser(page, 'e2e_bob', 'Bob@12345', '鲍勃')
    await openAdmin(page)
    await openAdminTab(page, 'users')
    await expect(page.getByTestId('user-row-e2e_alice')).toBeVisible()

    const uname = 'e2e_new_' + Date.now()
    await page.getByTestId('user-create-btn').click()
    await page.getByTestId('user-username').fill(uname)
    await page.getByTestId('user-display').fill('新用户')
    await page.getByTestId('user-password').fill('NewUser@123')
    await page.getByTestId('user-submit').click()
    await expect(page.getByTestId(`user-row-${uname}`)).toBeVisible({ timeout: 10_000 })

    // 编辑显示名
    await page.getByTestId(`user-edit-${uname}`).click()
    await page.getByTestId('user-edit-display').fill('新用户改名')
    await page.getByTestId('user-edit-submit').click()
    await expect(page.getByTestId(`user-row-${uname}`)).toContainText('新用户改名')

    // 重置密码
    await page.getByTestId(`user-reset-${uname}`).click()
    await page.getByTestId('user-reset-password').fill('NewUser@456')
    await page.getByTestId('user-reset-submit').click()
    await expect(page.getByTestId('user-reset-password')).toHaveCount(0)

    // 禁用 / 启用
    const toggle = page.getByTestId(`user-toggle-${uname}`)
    await expect(toggle).toHaveAttribute('data-state', 'checked')
    await toggle.click()
    await expect(page.getByTestId(`user-row-${uname}`)).toContainText('禁用')
    await toggle.click()
    await expect(page.getByTestId(`user-row-${uname}`)).toContainText('启用')

    // 搜索过滤
    await page.getByTestId('user-search').fill(uname)
    await expect(page.getByTestId(`user-row-${uname}`)).toBeVisible()
    await expect(page.getByTestId('user-row-e2e_alice')).toHaveCount(0)
  })

  test('数据源管理：新建（含测试连接）、编辑、测试、删除；显示名与敏感列规则配置', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'datasources')
    await expect(page.getByTestId('ds-list')).toBeVisible()

    // 新建临时数据源
    await page.getByTestId('ds-create-btn').click()
    await page.getByTestId('ds-name').fill('临时测试库')
    await selectOption(page, 'ds-driver', 'PostgreSQL 10+')
    await page.getByTestId('ds-host').fill(PG.host)
    await page.getByTestId('ds-port').fill(String(PG.port))
    await page.getByTestId('ds-database').fill(PG.database)
    await page.getByTestId('ds-username').fill(PG.username)
    await page.getByTestId('ds-password').fill(PG.password)
    await page.getByTestId('ds-test-btn').click()
    await expect(page.getByTestId('ds-test-result')).toContainText('连接成功', { timeout: 15_000 })
    await page.getByTestId('ds-submit').click()
    await expect(page.getByTestId('ds-card-临时测试库')).toBeVisible()

    // 编辑改名
    await page.getByTestId('ds-detail-edit').click()
    await page.getByTestId('ds-name').fill('临时测试库改')
    await page.getByTestId('ds-submit').click()
    await expect(page.getByTestId('ds-card-临时测试库改')).toBeVisible()
    await expect(page.getByTestId('ds-detail-name')).toContainText('临时测试库改')

    // 测试连接（已保存）
    await page.getByTestId('ds-detail-test').click()
    await expect(page.getByText(/临时测试库改.*连接成功/)).toBeVisible()

    // 删除临时数据源
    await page.getByTestId('ds-detail-delete').click()
    await page.getByTestId('ds-delete-confirm').click()
    await expect(page.getByTestId('ds-card-临时测试库改')).toHaveCount(0)

    // 主数据源：显示名配置
    await page.getByTestId(`ds-card-${DS_NAME}`).click()
    await page.getByTestId('ds-tab-labels').click()
    await expect(page.getByTestId('label-add')).toBeVisible()
    const labels = [
      { s: 'public', t: 't_orders', c: '', v: '订单主表' },
      { s: 'public', t: 't_orders', c: 'order_no', v: '订单号(别名)' },
      { s: 'public', t: 't_user', c: 'email', v: '电子邮箱' },
    ]
    for (let i = 0; i < labels.length; i++) {
      await page.getByTestId('label-add').click()
      await page.getByTestId(`label-schema-${i}`).fill(labels[i].s)
      await page.getByTestId(`label-table-${i}`).fill(labels[i].t)
      if (labels[i].c) await page.getByTestId(`label-column-${i}`).fill(labels[i].c)
      await page.getByTestId(`label-value-${i}`).fill(labels[i].v)
    }
    await page.getByTestId('label-save').click()
    await expect(page.getByText('显示名配置已保存')).toBeVisible()

    // 主数据源：敏感列规则
    await page.getByTestId('ds-tab-rules').click()
    await page.getByTestId('rule-schema').fill('public')
    await page.getByTestId('rule-table').fill('t_user')
    await page.getByTestId('rule-column').fill('phone')
    await page.getByTestId('rule-add').click()
    await expect(page.getByText('敏感列规则已添加')).toBeVisible()
    await expect(page.getByTestId('ds-detail')).toContainText('phone')

    await page.getByTestId('rule-table').fill('t_user')
    await page.getByTestId('rule-column').fill('email')
    await selectOption(page, 'rule-mode', '隐藏（完全不可见）')
    await page.getByTestId('rule-add').click()
    await expect(page.getByTestId('ds-detail')).toContainText('email')
    await expect(page.getByTestId('ds-detail')).toContainText('隐藏')
  })

  test('权限管理：按用户配置数据源授权并勾选可导出，保存后持久生效', async ({ page }) => {
    await loginAdmin(page)
    await ensureUser(page, 'e2e_alice', 'Alice@5678', '爱丽丝')
    await ensureUser(page, 'e2e_bob', 'Bob@12345', '鲍勃')
    await openAdmin(page)
    await openAdminTab(page, 'perms')
    await expect(page.getByTestId('perms-panel')).toBeVisible()

    // 为 alice 配置整个连接只读 + 可导出
    await page.getByTestId('perm-config-user-e2e_alice').click()
    await expect(page.getByTestId('perm-user-select')).toContainText('e2e_alice')
    const aliceCard = page.getByTestId(`perm-ds-card-${DS_NAME}`)
    if (!(await aliceCard.isVisible().catch(() => false))) {
      await page.getByTestId('perm-add-ds-select').click()
      await page.getByRole('option').filter({ hasText: DS_NAME }).first().click()
      await page.getByTestId('perm-add-ds-btn').click()
    }
    await expect(aliceCard).toBeVisible()
    await selectOption(page, `perm-scope-type-${DS_NAME}-0`, '数据源级：整个数据源连接')
    await selectOption(page, `perm-rule-perm-${DS_NAME}-0`, '只读')
    const exp = page.getByTestId(`perm-rule-export-${DS_NAME}-0`)
    if (!(await exp.isChecked())) await exp.click()

    // bob 保持无权限：若已有该数据源规则则清空
    await page.getByTestId('perm-config-user-e2e_bob').click()
    const bobCard = page.getByTestId(`perm-ds-card-${DS_NAME}`)
    if (await bobCard.isVisible().catch(() => false)) {
      const clearBtn = page.getByTestId(`perm-ds-clear-${DS_NAME}`)
      if (await clearBtn.isVisible().catch(() => false)) await clearBtn.click()
    }

    const saveBtn = page.getByTestId('perms-save')
    await expect(saveBtn).toBeEnabled()
    await saveBtn.click()
    await expect(page.getByText(/权限已保存/)).toBeVisible()
    await expect(saveBtn).toBeDisabled()

    // 通过接口核对持久化结果（scopes 与兼容 entries 均正确）
    const res = await page.request.get('/api/admin/permissions', { headers: { 'X-Requested-With': 'datascope' } })
    const data = (await res.json()).data
    const alice = data.users.find((u: any) => u.username === 'e2e_alice')
    const ds = data.datasources.find((d: any) => d.name === DS_NAME)
    const scope = (data.scopes || []).find((e: any) => e.user_id === alice.id && e.datasource_id === ds.id)
    expect(scope).toBeTruthy()
    expect(scope.scope_type).toBe('connection')
    expect(scope.permission).toBe('read')
    expect(scope.can_export).toBe(true)
    const entry = (data.entries || []).find((e: any) => e.user_id === alice.id && e.datasource_id === ds.id)
    expect(entry && entry.permission).toBe('read')
    const bob = data.users.find((u: any) => u.username === 'e2e_bob')
    const bobScopes = (data.scopes || []).filter((e: any) => e.user_id === bob.id && e.datasource_id === ds.id)
    expect(bobScopes.length).toBe(0)
  })

  test('审计日志：可按操作类型筛选并查看详情', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'audit')
    await expect(page.getByTestId('audit-table')).toBeVisible()
    await expect(page.getByTestId('audit-total')).toContainText('共')

    await selectOption(page, 'audit-action', '创建数据源')
    await page.getByTestId('audit-search').click()
    const row = page.locator('[data-testid^="audit-row-"]').first()
    await expect(row).toBeVisible()
    await expect(row).toContainText('datasource.create')
    await row.click()
    await expect(page.getByRole('dialog')).toContainText('操作类型')
    await expect(page.getByRole('dialog')).toContainText('datasource.create')
    await page.keyboard.press('Escape')
  })
})
