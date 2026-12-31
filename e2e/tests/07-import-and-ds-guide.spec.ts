import { test, expect, request as pwRequest } from '@playwright/test'
import fs from 'node:fs'
import { loginAdmin, openAdmin, openAdminTab, selectOption } from './helpers'

test.describe.configure({ mode: 'serial' })

const H = { 'X-Requested-With': 'datascope' }

test.describe('批量导入用户与数据源表单体验优化', () => {
  test('批量导入：模板下载、逐行校验（重复/弱密码/角色）、原子拒绝与成功导入', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'users')

    await page.getByTestId('user-import-btn').click()
    await expect(page.getByRole('dialog').getByText('批量导入用户', { exact: true })).toBeVisible()
    await expect(page.getByTestId('user-import-rules')).toBeVisible()

    // 1) 下载模板并验证 BOM 与表头
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('user-import-template-btn').click(),
    ])
    const dlPath = await download.path()
    const tpl = fs.readFileSync(dlPath)
    expect(tpl[0]).toBe(0xef)
    expect(tpl[1]).toBe(0xbb)
    expect(tpl[2]).toBe(0xbf)
    expect(tpl.toString('utf8')).toContain('用户名,显示名,初始密码,角色')

    // 2) 上传 .xlsx 扩展名直接给出友好提示
    await page.getByTestId('user-import-file').setInputFiles({
      name: 'wrong.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('PK\x03\x04binary'),
    })
    await expect(page.getByTestId('user-import-error')).toContainText('不支持直接上传 Excel')

    const runId = Date.now().toString(36).slice(-6)
    const uA = `imp_${runId}_a`
    const uB = `imp_${runId}_b`
    const uOk = `imp_${runId}_ok`
    const uDup = `imp_${runId}_d`
    const uWeak = `imp_${runId}_w`

    // 3) 含重复用户名（系统已存在 admin / 文件内重复）、弱密码的错误 CSV
    const mixedCsv = [
      '# 测试注释行',
      '用户名,显示名,初始密码,角色',
      'admin,重复管理员,Pass1234,user',
      `${uOk},应被保护的用户,Pass1234,普通用户`,
      `${uDup},第一次,Pass1234,user`,
      `${uDup},第二次,Pass1234,user`,
      `${uWeak},弱密码,123,user`,
    ].join('\r\n')
    await page.getByTestId('user-import-file').setInputFiles({
      name: 'mixed.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + mixedCsv, 'utf8'),
    })
    await expect(page.getByTestId('user-import-summary')).toContainText('共 5 行')
    await expect(page.getByTestId('user-import-summary')).toContainText('通过 2')
    await expect(page.getByTestId('user-import-summary')).toContainText('未通过 3')
    await expect(page.getByTestId('import-preview-err-3')).toContainText('用户名已存在')
    await expect(page.getByTestId('import-preview-err-6')).toContainText('用户名在本文件中重复')
    await expect(page.getByTestId('import-preview-err-6')).toContainText('第 5 行')
    await expect(page.getByTestId('import-preview-err-7')).toContainText('密码')
    await expect(page.getByTestId('user-import-invalid-tip')).toBeVisible()
    await expect(page.getByTestId('user-import-submit')).toBeDisabled()

    // 预览阶段绝不能落库
    const checkRes = await page.request.get(`/api/admin/users?q=${uOk}`, { headers: H })
    const checkBody = await checkRes.json()
    expect(checkBody.data.items.length).toBe(0)

    // 4) 重新上传合法文件（含带逗号引号显示名、中文角色）并成功导入
    const goodCsv = [
      '用户名,显示名,初始密码,角色',
      `${uA},"测试,一号",Pass1234,普通用户`,
      `${uB},批量二号,Pass1234,管理员`,
    ].join('\r\n')
    await page.getByTestId('user-import-file').setInputFiles({
      name: 'valid.csv', mimeType: 'text/csv', buffer: Buffer.from(goodCsv, 'utf8'),
    })
    await expect(page.getByTestId('user-import-valid-tip')).toBeVisible()
    await expect(page.getByTestId('user-import-submit')).toBeEnabled()
    await expect(page.getByTestId('user-import-submit')).toContainText('确认导入（2 人）')
    await page.getByTestId('user-import-submit').click()
    await expect(page.getByRole('dialog')).not.toBeVisible()

    // 列表搜索确认已创建且显示名含逗号
    await page.getByTestId('user-search').fill(uA)
    await expect(page.locator('[data-testid^="user-row-"]').first()).toContainText(uA)
    await expect(page.locator('[data-testid^="user-row-"]').first()).toContainText('测试,一号')

    // 独立上下文验证新用户密码可登录（不覆盖当前 admin 会话）
    const ctx = await pwRequest.newContext({ baseURL: process.env.DS_BASE_URL || 'http://127.0.0.1:9199' })
    const loginRes = await ctx.post('/api/auth/login', {
      headers: H, data: { username: uB, password: 'Pass1234' },
    })
    expect(loginRes.ok()).toBeTruthy()
    await ctx.dispose()

    // 5) 审计日志可按“批量导入用户”筛选
    await openAdminTab(page, 'audit')
    await selectOption(page, 'audit-action', '批量导入用户')
    await page.getByTestId('audit-search').click()
    await expect(page.locator('[data-testid^="audit-row-"]').first()).toContainText('user.batch_import')
    await expect(page.locator('[data-testid^="audit-row-"]').first()).toContainText('批量导入用户成功')
  })

  test('新建数据源：下拉标签无重复、黄色提示框横向铺满、各类型专属引导与参数联动', async ({ page }) => {
    await loginAdmin(page)
    await openAdmin(page)
    await openAdminTab(page, 'datasources')
    await page.getByTestId('ds-create-btn').click()
    await expect(page.getByTestId('ds-name')).toBeVisible()
    await page.evaluate(() => {
      window.localStorage.setItem('datascope-theme', 'light')
      document.documentElement.classList.remove('dark')
    })

    const guide = page.getByTestId('ds-driver-guide')
    await expect(guide).toBeVisible()

    // 黄色提示框横向铺满整个表单宽度（轮询等待弹窗动画与滚动条稳定后再量测）
    const formLocator = page.getByRole('dialog').locator('form')
    await expect.poll(async () => {
      const b = await guide.boundingBox()
      const f = await formLocator.boundingBox()
      return b && f ? Math.abs(b.width - f.width) + Math.abs(b.x - f.x) : 999
    }).toBeLessThan(2)

    // 浅色模式下背景为淡黄色
    const lightBg = await guide.evaluate((el) => getComputedStyle(el).backgroundColor)
    const m = lightBg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    expect(m).toBeTruthy()
    const [, r, g, b] = (m as RegExpMatchArray).map(Number)
    expect(r).toBeGreaterThan(240)
    expect(g).toBeGreaterThan(235)
    expect(b).toBeLessThan(250)
    expect(b).toBeLessThan(g)

    // 打开类型下拉：无“（只读）（只读）”，ClickHouse 标签唯一且不重复
    await page.getByTestId('ds-driver').click()
    const optionTexts = await page.getByRole('option').allInnerTexts()
    expect(optionTexts.length).toBe(8)
    for (const t of optionTexts) {
      expect(t).not.toContain('（只读）（只读）')
      expect(t.trim()).not.toBe('ClickHouse')
    }
    expect(optionTexts.filter((t) => t === 'ClickHouse（只读）').length).toBe(1)

    // 选择 ClickHouse：触发按钮也不重复，只读自动勾选且禁用
    await page.getByRole('option', { name: 'ClickHouse（只读）', exact: true }).click()
    await expect(page.getByTestId('ds-driver')).toHaveText('ClickHouse（只读）')
    await expect(page.getByTestId('ds-port')).toHaveValue('8123')
    await expect(guide).toContainText('ClickHouse 接入要点')
    await expect(page.getByTestId('ds-opt-secure')).toBeVisible()
    await expect(page.getByTestId('ds-readonly')).toBeChecked()
    await expect(page.getByTestId('ds-readonly')).toBeDisabled()

    // Oracle：切换连接方式 SID 联动标签和 JSON，11g 分页选项
    await selectOption(page, 'ds-driver', 'Oracle 11g / 12c+')
    await expect(page.locator('label[for="ds-db"]')).toHaveText('服务名（Service Name）')
    await expect(guide).toContainText('ROWNUM')
    await selectOption(page, 'ds-opt-oracle_conn', 'SID（实例标识）')
    await expect(page.locator('label[for="ds-db"]')).toHaveText('SID')
    await expect(page.getByTestId('ds-options')).toHaveValue(/"oracle_conn": "sid"/)
    // 默认即为 11g ROWNUM（11g/12c 通用），切到非默认 12c 写入 JSON，再切回默认移除该键
    await expect(page.getByTestId('ds-options')).not.toHaveValue(/oracle_compat/)
    await selectOption(page, 'ds-opt-oracle_compat', '仅 12c 及以上（OFFSET/FETCH）')
    await expect(page.getByTestId('ds-options')).toHaveValue(/"oracle_compat": "12c"/)
    await selectOption(page, 'ds-opt-oracle_compat', '11g 及以上通用（ROWNUM，默认）')
    await expect(page.getByTestId('ds-options')).not.toHaveValue(/oracle_compat/)

    // 达梦 DM8：Schema 标签与默认端口
    await selectOption(page, 'ds-driver', '达梦 DM8')
    await expect(page.locator('label[for="ds-db"]')).toHaveText('默认模式名（Schema）')
    await expect(page.getByTestId('ds-port')).toHaveValue('5236')
    await expect(guide).toContainText('模式（Schema）名')

    // SQL Server：实例名提示与 2008 兼容选项
    await selectOption(page, 'ds-driver', 'SQL Server 2012+ / 2008')
    await expect(page.getByTestId('ds-port')).toHaveValue('1433')
    await expect(page.getByTestId('ds-host')).toHaveAttribute('placeholder', /实例名/)
    await selectOption(page, 'ds-opt-sqlserver_compat', '2008（ROW_NUMBER 分页）')
    await expect(page.getByTestId('ds-options')).toHaveValue(/"sqlserver_compat": "2008"/)

    // PostgreSQL / Vastbase：sslmode 默认值
    await selectOption(page, 'ds-driver', 'PostgreSQL 10+')
    await expect(page.locator('label[for="ds-db"]')).toHaveText('数据库名（Database）')
    await expect(page.getByTestId('ds-opt-sslmode')).toContainText('prefer')
    await selectOption(page, 'ds-driver', 'Vastbase G100 / openGauss')
    await expect(page.getByTestId('ds-opt-sslmode')).toContainText('disable')

    // MySQL：默认端口 3306、模式过滤示例、sslmode 写入
    await selectOption(page, 'ds-driver', 'MySQL 5.7 / 8.x')
    await expect(page.getByTestId('ds-port')).toHaveValue('3306')
    await page.getByTestId('ds-opt-example').click()
    await expect(page.getByTestId('ds-options')).toHaveValue(/"include_schemas"/)
    await selectOption(page, 'ds-opt-sslmode', 'require（启用 SSL/TLS）')
    await expect(page.getByTestId('ds-options')).toHaveValue(/"sslmode": "require"/)
    await expect(page.getByTestId('ds-opts-error')).not.toBeVisible()

    // 手动破坏 JSON 时给出即时红字提示，结构化控件不覆盖输入
    await page.getByTestId('ds-options').fill('{ bad json')
    await expect(page.getByTestId('ds-opts-error')).toBeVisible()
    await selectOption(page, 'ds-opt-sslmode', 'skip-verify（启用 TLS 并跳过证书校验）')
    await expect(page.getByTestId('ds-options')).toHaveValue('{ bad json')

    // Doris：端口与 Unique Key 提示
    await selectOption(page, 'ds-driver', 'Apache Doris（MySQL 协议）')
    await expect(page.getByTestId('ds-port')).toHaveValue('9030')
    await expect(guide).toContainText('Unique Key')

    // 深色模式下提示框仍清晰可见、铺满宽度
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(150)
    const darkColor = await guide.locator('div.text-sm.font-semibold').evaluate((el) => getComputedStyle(el).color)
    const dm = darkColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    expect(dm).toBeTruthy()
    expect(Number((dm as RegExpMatchArray)[1])).toBeGreaterThan(200) // 深色下标题为高亮浅琥珀色
    const darkBox = await guide.boundingBox()
    const darkForm = await formLocator.boundingBox()
    expect(Math.abs((darkBox as any).width - (darkForm as any).width)).toBeLessThan(2)

    await page.keyboard.press('Escape')
  })
})
