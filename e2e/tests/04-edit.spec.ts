import { test, expect, Page } from '@playwright/test'
import { DS_NAME, loginAdmin, openTable, selectOption } from './helpers'

test.describe.configure({ mode: 'serial' })

async function waitCount(page: Page, n: number) {
  await expect(page.getByTestId('total-count')).toContainText(`共 ${n} 行`)
}

async function editCell(page: Page, rowIdx: number, col: string, value: string) {
  await page.getByTestId(`cell-${rowIdx}-${col}`).dblclick()
  await expect(page.getByTestId('edit-drawer')).toBeVisible()
  await page.getByTestId('edit-input').fill(value)
  await page.getByTestId('edit-save').click()
  await expect(page.getByTestId('edit-drawer')).toBeHidden()
}

test.describe('数据编辑：暂存、提交、校验、撤销、冲突、删除', () => {
  test('单元格编辑暂存与提交、乐观锁冲突回滚、校验与放弃保护', async ({ page, browser }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)
    // 固定按主键升序，避免 PostgreSQL UPDATE 后堆表物理顺序变化影响 rowIndex 断言
    await page.getByTestId('btn-default-sort').click()
    await selectOption(page, 'ds-col', 'id')
    await selectOption(page, 'ds-dir', '升序')
    await page.getByTestId('ds-save').click()
    await expect(page.getByText(/已保存默认排序/)).toBeVisible()
    await expect(page.getByTestId('cell-0-id')).toHaveText('1')

    const origRemark = (await page.getByTestId('cell-0-remark').innerText()).trim()
    const origCustomer = (await page.getByTestId('cell-0-customer_name').innerText()).trim()

    // 双击单元格打开抽屉，暂存两处修改
    await editCell(page, 0, 'remark', 'E2E 备注 A')
    await expect(page.getByTestId('action-bar')).toContainText('1')
    await expect(page.getByTestId('action-bar')).toContainText('1 处修改')
    await expect(page.getByTestId('cell-0-remark')).toContainText('E2E 备注 A')

    await editCell(page, 0, 'customer_name', '客户改名')
    await expect(page.getByTestId('action-bar')).toContainText('2 处修改')

    // 数值校验：非整数被拦截
    await page.getByTestId('cell-0-qty').dblclick()
    await expect(page.getByTestId('edit-drawer')).toBeVisible()
    await page.getByTestId('edit-input').fill('abc')
    await page.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-error')).toContainText('需要填写整数')
    // 设为 NULL 暂存后撤销
    await page.getByTestId('edit-null').check()
    await page.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-drawer')).toBeHidden()
    await expect(page.getByTestId('action-bar')).toContainText('3 处修改')
    await page.getByTestId('cell-0-qty').dblclick()
    await expect(page.getByTestId('edit-drawer')).toBeVisible()
    await page.getByTestId('edit-undo').click()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByTestId('action-bar')).toContainText('2 处修改')

    // 提交前确认弹窗，取消后保留暂存；再次提交成功
    await page.getByTestId('btn-submit-open').click()
    await expect(page.getByText('确认提交修改？')).toBeVisible()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByTestId('action-bar')).toBeVisible()
    await page.getByTestId('btn-submit-open').click()
    await page.getByTestId('confirm-submit').click()
    await expect(page.getByText(/提交成功：修改 1 行，删除 0 行/)).toBeVisible()
    await expect(page.getByTestId('action-bar')).toHaveCount(0)
    await expect(page.getByTestId('cell-0-remark')).toContainText('E2E 备注 A')
    await expect(page.getByTestId('cell-0-customer_name')).toContainText('客户改名')

    // 乐观锁冲突：第二个会话抢先修改同一行
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p2 = await ctx2.newPage()
    await loginAdmin(p2)
    await openTable(p2, DS_NAME, 'public', 't_orders')
    await waitCount(p2, 25)
    await expect(p2.getByTestId('cell-0-id')).toHaveText('1')

    // 会话 1 暂存待提交修改
    await editCell(page, 0, 'remark', '冲突提交')
    await expect(page.getByTestId('action-bar')).toContainText('1 处修改')

    // 会话 2 修改同一列并成功提交
    await editCell(p2, 0, 'remark', '外部会话修改')
    await p2.getByTestId('btn-submit-open').click()
    await p2.getByTestId('confirm-submit').click()
    await expect(p2.getByText(/提交成功：修改 1 行/)).toBeVisible()

    // 会话 1 提交冲突 → 整批回滚、错误回填到行
    await page.getByTestId('btn-submit-open').click()
    await page.getByTestId('confirm-submit').click()
    await expect(page.getByTestId('submit-error')).toBeVisible()
    await expect(page.getByTestId('row-error-0')).toBeVisible()
    await expect(page.getByTestId('action-bar')).toBeVisible()
    await expect(page.getByTestId('cell-0-remark')).toContainText('冲突提交')

    // 放弃修改并刷新，看到会话 2 的修改
    await page.getByTestId('btn-discard-refresh').click()
    await expect(page.getByTestId('action-bar')).toHaveCount(0)
    await expect(page.getByTestId('cell-0-remark')).toContainText('外部会话修改')

    // 会话 2 恢复原始值，保持测试数据可重复
    await editCell(p2, 0, 'remark', origRemark)
    await editCell(p2, 0, 'customer_name', origCustomer)
    await p2.getByTestId('btn-submit-open').click()
    await p2.getByTestId('confirm-submit').click()
    await expect(p2.getByText(/提交成功：修改 1 行/)).toBeVisible()
    await ctx2.close()

    // 刷新页面后确认恢复
    await page.reload()
    await expect(page.getByTestId('workbench')).toBeVisible()
    await openTable(page, DS_NAME, 'public', 't_orders')
    await waitCount(page, 25)
    await expect(page.getByTestId('cell-0-remark')).toContainText(origRemark)
    await expect(page.getByTestId('cell-0-customer_name')).toContainText(origCustomer)

    // 未提交修改的导航保护：取消保留，确认则放弃并刷新
    await editCell(page, 0, 'remark', '临时未提交')
    await page.getByTestId('btn-refresh').click()
    await expect(page.getByText('放弃未提交的修改？')).toBeVisible()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByTestId('action-bar')).toBeVisible()
    await page.getByTestId('btn-refresh').click()
    await page.getByTestId('confirm-guard').click()
    await expect(page.getByTestId('action-bar')).toHaveCount(0)
    await expect(page.getByTestId('cell-0-remark')).toContainText(origRemark)
  })

  test('单行删除、撤销、批量删除与事务提交', async ({ page }) => {
    await loginAdmin(page)
    await openTable(page, DS_NAME, 'public', 't_e2e_del')
    await waitCount(page, 5)

    // 单行删除（先暂存再撤销）
    await page.getByTestId('row-delete-4').click()
    await page.getByTestId('confirm-delete-row').click()
    await expect(page.getByTestId('undo-delete-4')).toBeVisible()
    await expect(page.getByTestId('action-bar')).toContainText('1 行删除')
    await page.getByTestId('undo-delete-4').click()
    await expect(page.getByTestId('action-bar')).toHaveCount(0)
    await waitCount(page, 5)

    // 单行删除 + 多选批量删除
    await page.getByTestId('row-delete-0').click()
    await page.getByTestId('confirm-delete-row').click()
    await page.getByTestId('row-check-1').click()
    await page.getByTestId('row-check-2').click()
    await expect(page.getByText('已选 2 行')).toBeVisible()
    await page.getByTestId('batch-delete-btn').click()
    await expect(page.getByText('确认删除所选的 2 行？')).toBeVisible()
    await page.getByTestId('confirm-batch-delete').click()
    await expect(page.getByTestId('action-bar')).toContainText('3 行删除')

    await page.getByTestId('btn-submit-open').click()
    await page.getByTestId('confirm-submit').click()
    await expect(page.getByText(/提交成功：修改 0 行，删除 3 行/)).toBeVisible()
    await waitCount(page, 2)
    await expect(page.getByTestId('cell-0-name')).toContainText('待删除四')
    await expect(page.getByTestId('cell-1-name')).toContainText('待删除五')
  })
})
