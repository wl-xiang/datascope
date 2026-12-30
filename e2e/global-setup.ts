import { request } from '@playwright/test'

const baseURL = process.env.DS_BASE_URL || 'http://127.0.0.1:9100'
const adminUser = process.env.DS_ADMIN_USER || 'admin'
const adminPass = process.env.DS_ADMIN_PASSWORD || 'admin@1234'
const dsName = process.env.DS_E2E_DS_NAME || 'E2E订单库'

export const PG = {
  driver: 'postgres',
  host: process.env.DS_PG_HOST || '127.0.0.1',
  port: Number(process.env.DS_PG_PORT || 55432),
  database: process.env.DS_PG_DATABASE || 'dsdb',
  username: process.env.DS_PG_USER || 'ds',
  password: process.env.DS_PG_PASSWORD || 'dspass123',
}

export default async function globalSetup() {
  const ctx = await request.newContext({
    baseURL,
    extraHTTPHeaders: { 'X-Requested-With': 'datascope' },
  })
  try {
    const login = await ctx.post('/api/auth/login', { data: { username: adminUser, password: adminPass } })
    if (!login.ok()) {
      throw new Error(`E2E global-setup 登录失败：HTTP ${login.status()} ${await login.text()}`)
    }
    const list = await (await ctx.get('/api/admin/datasources')).json()
    for (const d of list?.data?.items || []) {
      if (d.name === dsName) {
        await ctx.delete(`/api/admin/datasources/${encodeURIComponent(d.id)}`)
      }
    }
    const created = await ctx.post('/api/admin/datasources', {
      data: { name: dsName, ...PG, options: {}, read_only: false, enabled: true },
    })
    if (!created.ok()) {
      throw new Error(`E2E global-setup 创建数据源失败：HTTP ${created.status()} ${await created.text()}`)
    }
    const testConn = await ctx.post('/api/admin/datasources/test', { data: PG })
    const tc = await testConn.json()
    if (!testConn.ok() || !tc?.data?.ok) {
      throw new Error(`E2E 无法连接测试数据库：${JSON.stringify(tc)}`)
    }
  } finally {
    await ctx.dispose()
  }
}
