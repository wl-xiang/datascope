import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './lib/api'
import type { Me } from './lib/types'
import LoginPage from './pages/LoginPage'
import Workbench from './pages/Workbench'
import AdminPage from './pages/AdminPage'
import ChangePasswordDialog from './components/ChangePasswordDialog'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Spinner } from './components/ui'
import { ShieldAlert } from 'lucide-react'

function getHash(): string {
  const h = window.location.hash || '#/'
  return h
}

export default function App() {
  const queryClient = useQueryClient()
  const [hash, setHash] = useState<string>(getHash())
  const [pwOpen, setPwOpen] = useState(false)
  const [hintOpen, setHintOpen] = useState(false)

  const meQuery = useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api.me()
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
  })

  useEffect(() => {
    const onHash = () => setHash(getHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(['me'], null)
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      setPwOpen(false)
      setHintOpen(false)
    }
    window.addEventListener('ds:unauthorized', onUnauthorized)
    return () => window.removeEventListener('ds:unauthorized', onUnauthorized)
  }, [queryClient])

  const me = meQuery.data || null

  useEffect(() => {
    if (me && me.role === 'admin' && me.password_hint) {
      let dismissed = false
      try {
        dismissed = window.sessionStorage.getItem('ds-pw-hint-dismissed') === '1'
      } catch {
        dismissed = false
      }
      if (!dismissed) setHintOpen(true)
    }
  }, [me])

  const dismissHint = useCallback(() => {
    try {
      window.sessionStorage.setItem('ds-pw-hint-dismissed', '1')
    } catch {
      // ignore
    }
    setHintOpen(false)
  }, [])

  const handleLogin = useCallback(
    (loggedIn: Me) => {
      queryClient.setQueryData(['me'], loggedIn)
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      if (getHash().startsWith('#/admin') && loggedIn.role !== 'admin') {
        window.location.hash = '#/'
      }
    },
    [queryClient],
  )

  const handleLogout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // ignore
    }
    queryClient.setQueryData(['me'], null)
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    setPwOpen(false)
  }, [queryClient])

  if (meQuery.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center ds-bg">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          正在加载…
        </div>
      </div>
    )
  }

  if (meQuery.isError) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4 ds-bg">
        <div className="glass w-full max-w-sm rounded-xl p-6 text-center">
          <p className="mb-4 text-sm text-destructive">加载失败：{(meQuery.error as any)?.message || '网络错误'}</p>
          <Button onClick={() => meQuery.refetch()}>重试</Button>
        </div>
      </div>
    )
  }

  if (!me) {
    return <LoginPage onLogin={handleLogin} />
  }

  const isAdminRoute = hash.startsWith('#/admin')

  return (
    <>
      {isAdminRoute && me.role === 'admin' ? (
        <AdminPage me={me} onBack={() => (window.location.hash = '#/')} onLogout={handleLogout} onChangePassword={() => setPwOpen(true)} />
      ) : (
        <Workbench me={me} onOpenAdmin={() => (window.location.hash = '#/admin')} onLogout={handleLogout} onChangePassword={() => setPwOpen(true)} />
      )}

      <ChangePasswordDialog
        open={pwOpen}
        onOpenChange={setPwOpen}
        onChanged={() => {
          // 密码已修改，当前会话失效，回到登录页
          queryClient.setQueryData(['me'], null)
          queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
        }}
      />

      <Dialog
        open={hintOpen}
        onOpenChange={(v) => {
          if (!v) dismissHint()
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-full bg-warning/20 text-warning-foreground dark:text-warning">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <DialogTitle>请及时修改管理员初始密码</DialogTitle>
            <DialogDescription>当前管理员账号仍在使用初始密码，存在安全风险，建议立即修改为强密码。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={dismissHint}>
              稍后再说
            </Button>
            <Button
              onClick={() => {
                dismissHint()
                setPwOpen(true)
              }}
            >
              立即修改
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
