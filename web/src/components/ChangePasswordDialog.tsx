import { useState } from 'react'
import { api } from '../lib/api'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Input, Label, Alert, Spinner } from './ui'
import { toastSuccess } from './toast'

export default function ChangePasswordDialog({
  open, onOpenChange, onChanged,
}: { open: boolean; onOpenChange: (v: boolean) => void; onChanged?: () => void }) {
  const [oldPw, setOldPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  function reset() {
    setOldPw('')
    setNewPw('')
    setConfirm('')
    setError('')
    setLoading(false)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!oldPw || !newPw) {
      setError('请填写原密码和新密码')
      return
    }
    if (newPw.length < 8 || !/[A-Za-z]/.test(newPw) || !/[0-9]/.test(newPw)) {
      setError('新密码长度至少 8 位，且必须同时包含字母和数字')
      return
    }
    if (newPw !== confirm) {
      setError('两次输入的新密码不一致')
      return
    }
    if (newPw === oldPw) {
      setError('新密码不能与原密码相同')
      return
    }
    setLoading(true)
    setError('')
    try {
      await api.changePassword(oldPw, newPw)
      toastSuccess('密码修改成功，请使用新密码重新登录')
      reset()
      onOpenChange(false)
      if (onChanged) onChanged()
    } catch (err: any) {
      setError(err?.message || '修改密码失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset()
        onOpenChange(v)
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>修改密码</DialogTitle>
          <DialogDescription>修改成功后当前会话将失效，需要使用新密码重新登录。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          {error && <Alert variant="destructive">{error}</Alert>}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pw-old">原密码</Label>
            <Input id="pw-old" data-testid="pw-old" type="password" autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pw-new">新密码（至少 8 位，包含字母和数字）</Label>
            <Input id="pw-new" data-testid="pw-new" type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pw-confirm">确认新密码</Label>
            <Input id="pw-confirm" data-testid="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
            <Button type="submit" disabled={loading} data-testid="pw-submit">
              {loading && <Spinner />}
              确认修改
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
