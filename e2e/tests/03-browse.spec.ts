import { test, expect } from '@playwright/test'
import * as fs from 'fs'
import { DS_NAME, loginAdmin, openTable, selectOption } from './helpers'

test.describe.configure({ mode: 'serial' })

async function waitCount(page: import('@playwright/test').Page, n: number) {
  await expect(page.getByTestId('total-count')).toContainText(`共 ${n} 行`)
}

test.describe('数据浏览：侧边栏、表格、分页、排序、筛选、导出', () => {
  test('侧边栏展开连接/模式/表，显示别名/注释与只读降级', async ({ page }) => {
    await loginAdmin(page)
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toBeVisible()
    await expect(page.getByTestId(`conn-item-${DS_NAME}`)).toContainText('读写')
    await openTable(page, DS_NAME, 'public', 't_orders')

    await expect(page.getByTestId('table-title')).toContainText('订单主表')
    await expect(page.getByTestId('badge-writable')).toContainText('可编辑')
    await expect(page.getByTestId('th-order_no')).toContainText('订单号(别名)')
    await expect(page.getByTestId('th-order_no')).toContainText('order_no')
    await expect(page.getByTestId('th-customer_name')).toContainText('客户名称')
    await expect(page.getByTestId('th-customer_name')).toContainText('customer_name')
    await waitCount(page, 25)
    await expect(page.getByTestId('cell-0-id')).toContainText('1')
    await expect(page.getByTestId('cell-0-remark')).toContainText('=1+1')
    await expect(page.getByTestId('cell-4-remark')).toContainText('第一行')
    // 超长文本截断，点击弹出全文查看（FR-BROWSE-13）
    await expect(page.getByTestId('cell-5-remark')).toContainText('…')
    await page.getByTestId('cell-5-remark').locator('button[title="点击查看全文"]').click()
    await expect(page.getByTestId('fulltext-dialog')).toBeVisible()
    await expect(page.getByTestId('fulltext-dialog')).toContainText('长文本内容')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('fulltext-dialog')).toHaveCount(0)

    // 无主键表：只读、无编辑/删除入口
    await openTable(page, DS_NAME, 'public', 't_nopk')
    await expect(page.getByTestId('badge-readonly')).toContainText('只读 · 无主键')
    await expect(page.getByTestId('row-edit-0')).toHaveCount(0)
    await expect(page.getByTestId('row-delete-0')).toHaveCount(0)
    await expect(page.getByTestId('row-check-0')).toHaveCount(0)
    await waitCount(page, 2)
  })

  test('排序、分页、列显隐与默认排序持久化', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)

    // 单列排序：升序 → 降序 → 恢复自然顺序
    const qtyHeader = page.getByTestId('th-qty')
    await qtyHeader.click()
    await expect(page.getByTestId('cell-0-qty')).toHaveText('1')
    // Shift+点击追加第二排序字段
    const multiReq = page.waitForRequest((r) => r.url().endsWith('/query') && (r.postDataJSON()?.sorts?.length || 0) === 2)
    await page.getByTestId('th-id').click({ modifiers: ['Shift'] })
    const reqBody = (await multiReq).postDataJSON()
    expect(reqBody.sorts).toEqual([{ column: 'qty', dir: 'asc' }, { column: 'id', dir: 'asc' }])
    await expect(page.getByTestId('cell-0-id')).toHaveText('4')
    // 取消多列排序：再次点击 qty（升序→降序→无排序）
    await qtyHeader.click()
    await expect(page.getByTestId('cell-0-qty')).toHaveText('4')
    await qtyHeader.click()
    await expect(page.getByTestId('cell-0-id')).toHaveText('1')

    // 每页条数支持 500，且可跳转到指定页
    await selectOption(page, 'page-size', '500 条')
    await expect(page.getByTestId('page-info')).toContainText('第 1 / 1 页')
    await expect(page.locator('tr.ds-row')).toHaveCount(25)
    await selectOption(page, 'page-size', '20 条')
    await expect(page.getByTestId('page-info')).toContainText('第 1 / 2 页')
    await expect(page.locator('tr.ds-row')).toHaveCount(20)
    await page.getByTestId('page-next').click()
    await expect(page.getByTestId('page-info')).toContainText('第 2 / 2 页')
    await expect(page.getByTestId('cell-0-id')).toHaveText('21')
    await page.getByTestId('page-prev').click()
    await expect(page.getByTestId('page-info')).toContainText('第 1 / 2 页')
    // 跳转到指定页
    await page.getByTestId('page-jump-input').fill('2')
    await page.getByTestId('page-jump-btn').click()
    await expect(page.getByTestId('page-info')).toContainText('第 2 / 2 页')
    await expect(page.getByTestId('cell-0-id')).toHaveText('21')
    await page.getByTestId('page-prev').click()
    await expect(page.getByTestId('page-info')).toContainText('第 1 / 2 页')
    await selectOption(page, 'page-size', '50 条')
    await expect(page.locator('tr.ds-row')).toHaveCount(25)

    // 列显隐：勾选后点"应用"才写入偏好，刷新后保持
    await page.getByTestId('btn-columns').click()
    await page.getByTestId('col-toggle-remark').click()
    await expect(page.getByTestId('th-remark')).toHaveCount(0)
    await page.getByTestId('cols-apply').click()
    await expect(page.getByTestId('th-remark')).toHaveCount(0)
    await page.waitForTimeout(300)
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)
    await expect(page.getByTestId('th-remark')).toHaveCount(0)
    await page.getByTestId('btn-columns').click()
    await page.getByTestId('col-toggle-remark').click()
    await expect(page.getByTestId('th-remark')).toBeVisible()
    await page.getByTestId('cols-apply').click()
    await page.keyboard.press('Escape')

    // 默认排序：qty 降序，保存后刷新仍生效
    await page.getByTestId('btn-default-sort').click()
    await selectOption(page, 'ds-col', 'qty')
    await selectOption(page, 'ds-dir', '降序')
    await page.getByTestId('ds-save').click()
    await expect(page.getByText(/已保存默认排序/)).toBeVisible()
    await expect(page.getByTestId('default-sort-applied')).toBeVisible()
    await expect(page.getByTestId('cell-0-qty')).toHaveText('4')

    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)
    await expect(page.getByTestId('default-sort-applied')).toBeVisible()
    await expect(page.getByTestId('cell-0-qty')).toHaveText('4')

    // 清除默认排序
    await page.getByTestId('btn-default-sort').click()
    await page.getByTestId('ds-clear').click()
    await expect(page.getByTestId('default-sort-applied')).toHaveCount(0)
    await expect(page.getByTestId('cell-0-id')).toHaveText('1')
  })

  test('多条件筛选、校验、空结果、恢复上次筛选（不自动应用）', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)

    // 条件一：status 等于 paid
    await page.getByTestId('btn-filter').click()
    await page.getByTestId('filter-add').click()
    await selectOption(page, 'filter-col-0', 'status')
    await selectOption(page, 'filter-op-0', '等于')
    await page.getByTestId('filter-val-0').fill('paid')
    await page.getByTestId('filter-apply').click()
    await expect(page.getByTestId('filter-chip-0')).toContainText('paid')
    await waitCount(page, 7)

    // 条件二：qty 区间 1~1（paid 行 qty 均为 2，AND 后为空）
    await page.getByTestId('btn-filter').click()
    await page.getByTestId('filter-add').click()
    await selectOption(page, 'filter-col-1', 'qty')
    await selectOption(page, 'filter-op-1', '区间')
    await page.getByTestId('filter-val-1').fill('1')
    await page.getByTestId('filter-val2-1').fill('1')
    await page.getByTestId('filter-apply').click()
    await expect(page.getByTestId('filter-chip-1')).toContainText('qty')
    await waitCount(page, 0)
    await expect(page.getByTestId('empty-state')).toContainText('没有符合当前筛选条件的数据')

    // 清空条件后可恢复上次筛选
    await page.getByTestId('empty-clear-filter').click()
    await waitCount(page, 25)
    await expect(page.getByTestId('filter-chip-0')).toHaveCount(0)
    await expect(page.getByTestId('btn-restore-filters')).toBeVisible()
    await page.getByTestId('btn-restore-filters').click()
    await expect(page.getByTestId('filter-chip-0')).toBeVisible()
    await expect(page.getByTestId('filter-chip-1')).toBeVisible()
    await waitCount(page, 0)

    // 去掉第二个条件 → 回到 status=paid 的 7 行
    await page.getByTestId('filter-chip-remove-1').click()
    await waitCount(page, 7)

    // 非法数值校验
    await page.getByTestId('btn-filter').click()
    await page.getByTestId('filter-add').click()
    await selectOption(page, 'filter-col-1', 'qty')
    await selectOption(page, 'filter-op-1', '大于')
    await page.getByTestId('filter-val-1').fill('abc')
    await page.getByTestId('filter-apply').click()
    await expect(page.getByTestId('filter-err-1')).toContainText('需要填写整数')
    await page.getByRole('button', { name: '取消', exact: true }).click()

    // 清空后重新加载：不自动应用上次筛选，但可一键恢复
    await page.getByTestId('filter-clear-all').click()
    await waitCount(page, 25)
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)
    await expect(page.getByTestId('filter-chip-0')).toHaveCount(0)
    await expect(page.getByTestId('btn-restore-filters')).toBeVisible()
    await page.getByTestId('btn-restore-filters').click()
    await expect(page.getByTestId('filter-chip-0')).toContainText('status')
    await waitCount(page, 7)

    // 清理筛选，便于后续测试
    await page.getByTestId('filter-clear-all').click()
    await waitCount(page, 25)
  })

  test('CSV 导出：BOM、显示名列头、多行转义与公式注入防护', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)

    await page.getByTestId('btn-export').click()
    await expect(page.getByTestId('export-dialog')).toBeVisible()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-confirm').click(),
    ])
    expect(download.suggestedFilename()).toMatch(/\.csv$/)
    const filePath = await download.path()
    expect(filePath).toBeTruthy()
    const raw = fs.readFileSync(filePath as string)
    expect(raw[0]).toBe(0xef)
    expect(raw[1]).toBe(0xbb)
    expect(raw[2]).toBe(0xbf)
    const content = raw.toString('utf8').replace(/^\uFEFF/, '')
    const lines = content.split('\r\n')
    const header = lines[0]
    // FR-EXPORT-09：列头使用显示名（别名 > 注释 > 原始名），不输出原始列名
    expect(header).toContain('订单号(别名)')
    expect(header).toContain('客户名称')
    expect(header).not.toContain('customer_name')
    expect(header).toContain('remark')
    expect(header).toContain('amount')
    // 公式注入防护：=、+、-、@ 开头均前置单引号
    expect(content).toContain("'=1+1")
    expect(content).toContain("'+SUM(A1:A9)")
    expect(content).toContain("'-2+3")
    expect(content).toContain("'@cmd")
    // 多行文本保留且被引号包裹
    expect(content).toContain('"第一行\r\n第二行"')
    // 行数：表头 + 25 行数据（多行单元格导致 split 行数更多，用行首 ID 验证）
    expect(content).toMatch(/\r\n1,SO00001,/)
    expect(content).toMatch(/\r\n25,SO00025,/)
  })
})
