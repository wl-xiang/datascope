import { useState } from 'react'
import { api } from '../lib/api'
import type { Me } from '../lib/types'
import { Button, Input, Label, Alert, Spinner } from '../components/ui'
import { Compass, Lock, User } from 'lucide-react'

export default function LoginPage({ onLogin }: { onLogin: (me: Me) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入用户名和密码')
      return
    }
    setLoading(true)
    setError('')
    try {
      const me = await api.login(username.trim(), password)
      onLogin(me)
    } catch (err: any) {
      setError(err?.message || '登录失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4 ds-bg">
      <div className="ds-blob ds-blob-a" aria-hidden="true" />
      <div className="ds-blob ds-blob-b" aria-hidden="true" />
      <div className="glass relative z-10 w-full max-w-[420px] rounded-xl p-8 shadow-xl">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
            <Compass className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">DataScope</h1>
          <p className="mt-1 text-sm text-muted-foreground">数据罗盘 · 数据浏览与协作平台</p>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error && <Alert variant="destructive" onClose={() => setError('')}>{error}</Alert>}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="login-username">用户名</Label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="login-username"
                data-testid="login-username"
                className="pl-9"
                autoFocus
                autoComplete="username"
                placeholder="请输入用户名"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="login-password">密码</Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="login-password"
                data-testid="login-password"
                className="pl-9"
                type="password"
                autoComplete="current-password"
                placeholder="请输入密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>
          <Button type="submit" size="lg" className="mt-2 w-full" disabled={loading} data-testid="login-submit">
            {loading && <Spinner />}
            登录
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted-foreground">请使用管理员分配的账号登录，连续 5 次失败将锁定 5 分钟</p>
      </div>
    </div>
  )
}
