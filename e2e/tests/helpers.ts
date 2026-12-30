import { expect, Page, BrowserContext } from '@playwright/test'

export const ADMIN_USER = process.env.DS_ADMIN_USER || 'admin'
export const ADMIN_PASS = process.env.DS_ADMIN_PASSWORD || 'admin@1234'
export const DS_NAME = process.env.DS_E2E_DS_NAME || 'E2E订单库'
export const PG = {
  driver: 'postgres',
  host: process.env.DS_PG_HOST || '127.0.0.1',
  port: Number(process.env.DS_PG_PORT || 55432),
  database: process.env.DS_PG_DATABASE || 'dsdb',
  username: process.env.DS_PG_USER || 'ds',
  password: process.env.DS_PG_PASSWORD || 'dspass123',
}

export async function gotoLogin(page: Page) {
  await page.goto('/')
  await expect(page.getByTestId('login-username')).toBeVisible()
}

export async function dismissHintIfAny(page: Page) {
  const btn = page.getByRole('button', { name: '稍后再说' })
  try {
    await btn.waitFor({ state: 'visible', timeout: 1200 })
    await btn.click()
    await expect(btn).toBeHidden()
  } catch {
    // 非首次登录或已关闭
  }
}

export async function login(page: Page, username: string, password: string, dismissHint = true) {
  await gotoLogin(page)
  await page.getByTestId('login-username').fill(username)
  await page.getByTestId('login-password').fill(password)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('workbench')).toBeVisible()
  if (dismissHint) await dismissHintIfAny(page)
}

export async function logout(page: Page) {
  await page.getByTestId('user-menu').click()
  await page.getByTestId('menu-logout').click()
  await expect(page.getByTestId('login-username')).toBeVisible()
}

export async function loginAdmin(page: Page) {
  await login(page, ADMIN_USER, ADMIN_PASS)
}

/** HTTP 方式用管理员会话创建/重置普通用户（用于测试前置准备），返回用户 id。 */
export async function ensureUser(page: Page, username: string, password: string, displayName = '', role = 'user'): Promise<string> {
  const headers = { 'X-Requested-With': 'datascope' }
  const listRes = await page.request.get('/api/admin/users', { headers })
  expect(listRes.ok()).toBeTruthy()
  const users = (await listRes.json())?.data?.items || []
  const existing = users.find((u: any) => u.username === username)
  if (!existing) {
    const res = await page.request.post('/api/admin/users', {
      headers,
      data: { username, display_name: displayName || username, password, role },
    })
    expect(res.ok(), await res.text()).toBeTruthy()
    return (await res.json()).data.id
  }
  await page.request.patch(`/api/admin/users/${existing.id}`, {
    headers, data: { display_name: displayName || existing.display_name || username, role, enabled: true },
  })
  const reset = await page.request.post(`/api/admin/users/${existing.id}/reset-password`, { headers, data: { password } })
  expect(reset.ok(), await reset.text()).toBeTruthy()
  return existing.id
}

export async function openAdmin(page: Page) {
  await page.getByTestId('btn-admin').click()
  await expect(page.getByTestId('admin-page')).toBeVisible()
}

export async function openAdminTab(page: Page, tab: 'users' | 'datasources' | 'perms' | 'audit') {
  await page.getByTestId(`admin-tab-${tab}`).click()
}

export async function selectOption(page: Page, triggerTestId: string, optionLabel: string) {
  await page.getByTestId(triggerTestId).click()
  await page.getByRole('option', { name: optionLabel, exact: true }).click()
}

export async function openTable(page: Page, dsName: string, schema: string, table: string) {
  const block = page.getByTestId(`conn-block-${dsName}`)
  const conn = block.getByTestId(`conn-item-${dsName}`)
  await expect(conn).toBeVisible()
  // 若连接尚未展开，点击展开（同时切换当前连接）
  const schemaItem = block.getByTestId(`schema-item-${schema}`)
  if (!(await schemaItem.isVisible().catch(() => false))) {
    await conn.click()
  }
  await expect(schemaItem).toBeVisible()
  const tableItem = block.getByTestId(`table-item-${table}`)
  if (!(await tableItem.isVisible().catch(() => false))) {
    await schemaItem.click()
  }
  await expect(tableItem).toBeVisible()
  await tableItem.click()
  await expect(page.getByTestId('data-table')).toBeVisible()
}

export async function closeContext(ctx: BrowserContext) {
  await ctx.close()
}
