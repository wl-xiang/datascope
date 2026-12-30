import { test, expect } from '@playwright/test'
import { ADMIN_USER, ADMIN_PASS, gotoLogin, loginAdmin, logout, ensureUser, dismissHintIfAny } from './helpers'

test.describe('认证与会话', () => {
  test('未登录显示登录页，空提交与错误密码给出明确提示', async ({ page }) => {
    await gotoLogin(page)
    await page.getByTestId('login-submit').click()
    await expect(page.getByRole('alert')).toContainText('请输入用户名和密码')

    await page.getByTestId('login-username').fill(ADMIN_USER)
    await page.getByTestId('login-password').fill('wrong-password-123')
    await page.getByTestId('login-submit').click()
    await expect(page.getByRole('alert')).toContainText('用户名或密码错误')
    await expect(page.getByTestId('login-username')).toBeVisible()
  })

  test('管理员首次登录提示修改初始密码，关闭提示后工作台可用并保持会话', async ({ page }) => {
    await gotoLogin(page)
    await page.getByTestId('login-username').fill(ADMIN_USER)
    await page.getByTestId('login-password').fill(ADMIN_PASS)
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('workbench')).toBeVisible()
    // 管理员初始密码提示弹窗
    await expect(page.getByText('请及时修改管理员初始密码')).toBeVisible()
    await page.getByRole('button', { name: '稍后再说' }).click()
    await expect(page.getByText('请及时修改管理员初始密码')).toBeHidden()

    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await expect(page.getByTestId('login-username')).toHaveCount(0)
  })

  test('退出登录后回到登录页，刷新不再自动进入', async ({ page }) => {
    await loginAdmin(page)
    await logout(page)
    await page.reload()
    await expect(page.getByTestId('login-username')).toBeVisible()
  })

  test('普通用户可通过用户菜单修改密码，旧密码失效、新密码可登录', async ({ page, browser }) => {
    await loginAdmin(page)
    await ensureUser(page, 'e2e_pw', 'PwInit@1234', '改密用户')
    await logout(page)

    await gotoLogin(page)
    await page.getByTestId('login-username').fill('e2e_pw')
    await page.getByTestId('login-password').fill('PwInit@1234')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await dismissHintIfAny(page)

    await page.getByTestId('user-menu').click()
    await page.getByTestId('menu-change-password').click()
    await expect(page.getByTestId('pw-old')).toBeVisible()
    await page.getByTestId('pw-old').fill('PwInit@1234')
    await page.getByTestId('pw-new').fill('PwNext@5678')
    await page.getByTestId('pw-confirm').fill('PwNext@5678')
    await page.getByTestId('pw-submit').click()

    // 修改密码后会话失效，回到登录页
    await expect(page.getByTestId('login-username')).toBeVisible()
    await page.getByTestId('login-username').fill('e2e_pw')
    await page.getByTestId('login-password').fill('PwInit@1234')
    await page.getByTestId('login-submit').click()
    await expect(page.getByRole('alert')).toContainText('用户名或密码错误')

    await page.getByTestId('login-password').fill('PwNext@5678')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('workbench')).toBeVisible()

    // 独立上下文验证：新浏览器可用新密码登录
    const ctx2 = await browser.newContext()
    const page2 = await ctx2.newPage()
    await gotoLogin(page2)
    await page2.getByTestId('login-username').fill('e2e_pw')
    await page2.getByTestId('login-password').fill('PwNext@5678')
    await page2.getByTestId('login-submit').click()
    await expect(page2.getByTestId('workbench')).toBeVisible()
    await ctx2.close()
  })

  test('连续 5 次密码错误后账号锁定，正确密码也暂时无法登录', async ({ page }) => {
    await loginAdmin(page)
    await ensureUser(page, 'e2e_lock', 'Lock@12345', '锁定测试')
    await logout(page)

    await gotoLogin(page)
    for (let i = 0; i < 5; i++) {
      await page.getByTestId('login-username').fill('e2e_lock')
      await page.getByTestId('login-password').fill('bad-pass-' + i)
      await page.getByTestId('login-submit').click()
      await expect(page.getByRole('alert')).toContainText(/用户名或密码错误|登录失败次数过多/)
      // 等待提交按钮从 loading 恢复
      await expect(page.getByTestId('login-submit')).toBeEnabled()
    }
    await page.getByTestId('login-password').fill('Lock@12345')
    await page.getByTestId('login-submit').click()
    await expect(page.getByRole('alert')).toContainText('登录失败次数过多')
    await expect(page.getByTestId('login-username')).toBeVisible()
  })
})
