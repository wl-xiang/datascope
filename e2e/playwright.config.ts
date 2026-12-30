import { defineConfig } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

/**
 * DataScope E2E 配置。
 *
 * 环境变量：
 *   DS_BASE_URL          被测服务地址，默认 http://127.0.0.1:9100
 *   DS_CHROMIUM_PATH     指定浏览器可执行文件（例如自托管 Chrome 84 或本机缓存的 Chromium）
 *   DS_ADMIN_USER / DS_ADMIN_PASSWORD  管理员账号，默认 admin / admin@1234
 *   DS_PG_HOST / DS_PG_PORT / DS_PG_DATABASE / DS_PG_USER / DS_PG_PASSWORD
 *                        测试 PostgreSQL 连接信息（默认对应 e2e/README.md 中的本地容器）
 *   DS_E2E_DS_NAME       主测试数据源名称，默认 E2E订单库
 */
const hash = os.homedir()
const executableCandidates = [
  process.env.DS_CHROMIUM_PATH,
  path.join(hash, '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean) as string[]
const executablePath = executableCandidates.find((p) => fs.existsSync(p))

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL: process.env.DS_BASE_URL || 'http://127.0.0.1:9100',
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
