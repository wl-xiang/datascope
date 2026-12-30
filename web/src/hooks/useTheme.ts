import { useCallback, useEffect, useState } from 'react'

export type ThemeMode = 'system' | 'light' | 'dark'

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function applyTheme(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'system' && getSystemDark())
  document.documentElement.classList.toggle('dark', dark)
}

export function useTheme(): [ThemeMode, (m: ThemeMode) => void, () => void] {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem('datascope-theme')
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
    } catch {
      // ignore
    }
    return 'system'
  })

  useEffect(() => {
    applyTheme(mode)
    if (mode !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system')
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else if ((mq as any).addListener) (mq as any).addListener(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else if ((mq as any).removeListener) (mq as any).removeListener(onChange)
    }
  }, [mode])

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m)
    try {
      window.localStorage.setItem('datascope-theme', m)
    } catch {
      // ignore
    }
  }, [])

  const cycle = useCallback(() => {
    setModeState((prev) => {
      const order: ThemeMode[] = ['system', 'light', 'dark']
      const next = order[(order.indexOf(prev) + 1) % order.length]
      try {
        window.localStorage.setItem('datascope-theme', next)
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  return [mode, setMode, cycle]
}
