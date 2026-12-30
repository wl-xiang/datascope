import * as React from 'react'
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react'
import { cn } from './ui'

export interface ToastItem {
  id: number
  kind: 'success' | 'error' | 'info'
  message: string
}

let seq = 1
type Listener = (items: ToastItem[]) => void
let items: ToastItem[] = []
const listeners: Listener[] = []

function emit() {
  const snapshot = items.slice()
  listeners.forEach((l) => l(snapshot))
}

export function toast(message: string, kind: ToastItem['kind'] = 'info') {
  const id = seq++
  items = [...items, { id, kind, message }]
  emit()
  window.setTimeout(() => {
    items = items.filter((t) => t.id !== id)
    emit()
  }, 4200)
}

export function toastError(message: string) {
  toast(message, 'error')
}
export function toastSuccess(message: string) {
  toast(message, 'success')
}

export function Toaster() {
  const [list, setList] = React.useState<ToastItem[]>(items)
  React.useEffect(() => {
    listeners.push(setList)
    return () => {
      const i = listeners.indexOf(setList)
      if (i >= 0) listeners.splice(i, 1)
    }
  }, [])
  return (
    <div className="fixed bottom-5 left-1/2 z-[90] flex w-[92vw] max-w-md -translate-x-1/2 flex-col gap-2 pointer-events-none">
      {list.map((item) => (
        <div
          key={item.id}
          className={cn(
            'glass pointer-events-auto flex items-start gap-2 rounded-lg px-4 py-3 text-sm shadow-lg animate-slide-in',
            item.kind === 'error' && 'border-destructive/40 text-destructive dark:text-red-300',
            item.kind === 'success' && 'border-success/40 text-success dark:text-emerald-300',
          )}
        >
          {item.kind === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />}
          {item.kind === 'error' && <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />}
          {item.kind === 'info' && <Info className="h-4 w-4 shrink-0 mt-0.5" />}
          <span className="flex-1 break-words">{item.message}</span>
          <button
            type="button"
            className="shrink-0 opacity-60 hover:opacity-100"
            onClick={() => {
              items = items.filter((t) => t.id !== item.id)
              emit()
            }}
            aria-label="关闭通知"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
