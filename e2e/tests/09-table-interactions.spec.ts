import { test, expect, type Page } from '@playwright/test'
import { DS_NAME, loginAdmin, openTable } from './helpers'

test.describe.configure({ mode: 'serial' })

/** 打开主测试数据源的订单表（数据源不存在时跳过表格断言） */
async function openOrders(page: Page) {
  const conn = page.getByTestId(`conn-item-${DS_NAME}`)
  if (await conn.count() === 0) return false
  await openTable(page, DS_NAME, 'public', 't_orders')
  await expect(page.getByTestId('data-table')).toBeVisible()
  return true
}

test.describe('表格交互增强：单元格复制、字段搜索、日期比较符、分页宽度、列显示批量应用', () => {
  test('单元格悬停出现复制按钮，复制内容与原始值一致', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await loginAdmin(page)
    if (!(await openOrders(page))) test.skip(true, '未找到测试数据源')

    // 悬停单元格后出现复制按钮
    const cell = page.getByTestId('cell-0-order_no')
    await expect(cell).toBeVisible()
    const copyBtn = page.getByTestId('cell-copy-0-order_no')
    await expect(copyBtn).toHaveCount(1)
    await cell.hover()
    await expect(copyBtn).toBeVisible()
    await copyBtn.click()
    await expect(page.getByText(/已复制/)).toBeVisible()

    // 剪贴板内容 = 单元格原始值
    const clip = await page.evaluate(() => navigator.clipboard.readText())
    expect(clip).toBe((await cell.innerText()).trim())

    // 数值列复制的是原始数值（不带千分位），便于直接粘贴回表格
    const amountCell = page.getByTestId('cell-0-amount')
    await amountCell.hover()
    await page.getByTestId('cell-copy-0-amount').click()
    const clip2 = await page.evaluate(() => navigator.clipboard.readText())
    expect(clip2.replace(/,/g, '')).toBe((await amountCell.innerText()).trim().replace(/,/g, ''))
  })

  test('筛选字段下拉带搜索框，可按关键字过滤字段', async ({ page }) => {
    await loginAdmin(page)
    if (!(await openOrders(page))) test.skip(true, '未找到测试数据源')

    await page.getByTestId('btn-filter').click()
    await page.getByTestId('filter-add').click()
    await page.getByTestId('filter-col-0').click()
    const search = page.getByTestId('filter-col-search-0')
    await expect(search).toBeVisible()

    // 关键字过滤：只剩匹配项
    await search.fill('qty')
    await expect(page.getByRole('option', { name: 'qty', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: 'status', exact: true })).toHaveCount(0)
    await page.getByRole('option', { name: 'qty', exact: true }).click()
    await expect(page.getByTestId('filter-col-0')).toContainText('qty')
    // 第一个条件也要填值，否则整批校验不通过、无法应用
    await page.getByTestId('filter-val-0').fill('1')

    // 日期列的比较符补齐 >= 与 <=
    await page.getByTestId('filter-add').click()
    await page.getByTestId('filter-col-1').click()
    await page.getByTestId('filter-col-search-1').fill('delivery_date')
    await page.getByRole('option', { name: 'delivery_date', exact: true }).click()
    await page.getByTestId('filter-op-1').click()
    await expect(page.getByRole('option', { name: '大于等于', exact: true })).toBeVisible()
    await expect(page.getByRole('option', { name: '小于等于', exact: true })).toBeVisible()
    await page.getByRole('option', { name: '大于等于', exact: true }).click()
    await expect(page.getByTestId('filter-val-1')).toBeVisible()
    await page.getByTestId('filter-val-1').fill('2026-10-05')
    await page.getByTestId('filter-apply').click()
    await expect(page.getByTestId('filter-chip-1')).toContainText('大于等于')
    await expect(page.getByTestId('filter-chip-1')).toContainText('2026-10-05')
    await page.getByTestId('filter-clear-all').click()
  })

  test('分页页码显示不截断', async ({ page }) => {
    await loginAdmin(page)
    if (!(await openOrders(page))) test.skip(true, '未找到测试数据源')

    const info = page.getByTestId('page-info')
    await expect(info).toBeVisible()
    const box = await info.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(140)
    // 内容不溢出容器（未被截断）
    const overflow = await info.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    await expect(info).toContainText('页')
  })

  test('列显示改为勾选后一键应用，勾选阶段不发送请求', async ({ page }) => {
    await loginAdmin(page)
    if (!(await openOrders(page))) test.skip(true, '未找到测试数据源')

    let prefPuts = 0
    page.on('request', (req) => {
      if (req.method() === 'PUT' && req.url().includes('/api/ui/preferences/')) prefPuts++
    })

    await page.getByTestId('btn-columns').click()
    await expect(page.getByTestId('cols-apply')).toBeVisible()
    // 勾选多列：只改本地状态，不发请求
    await page.getByTestId('col-toggle-remark').click()
    await page.getByTestId('col-toggle-status').click()
    await expect(page.getByTestId('th-remark')).toHaveCount(0)
    await expect(page.getByTestId('th-status')).toHaveCount(0)
    await expect(page.getByTestId('cols-pending-badge')).toBeVisible()
    await page.waitForTimeout(400)
    expect(prefPuts).toBe(0)

    // 点应用：只发一次请求
    await page.getByTestId('cols-apply').click()
    await page.waitForTimeout(600)
    expect(prefPuts).toBe(1)
    await expect(page.getByTestId('th-remark')).toHaveCount(0)

    // 刷新后仍保持（说明已持久化）
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openOrders(page)
    await expect(page.getByTestId('th-remark')).toHaveCount(0)

    // 恢复列显示
    await page.getByTestId('btn-columns').click()
    await page.getByTestId('col-toggle-remark').click()
    await page.getByTestId('col-toggle-status').click()
    await page.getByTestId('cols-apply').click()
    await page.waitForTimeout(400)
    await expect(page.getByTestId('th-remark')).toBeVisible()
  })
})
