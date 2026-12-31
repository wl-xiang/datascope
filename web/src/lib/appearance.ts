import { useEffect, useState } from 'react'
import { computeRadiusPlan, RadiusStyle } from './radius'

export type ThemeMode = 'system' | 'light' | 'dark'

export interface AppearanceState {
  mode: ThemeMode
  colorKey: string // preset key or custom hex
  radiusStyle: RadiusStyle
  bgDecor: boolean
}

export interface ColorPreset {
  key: string
  label: string
  lightPrimary: string // HSL triple
  darkPrimary: string
  accentFgLight: string
  accentFgDark: string
  previewHex: string
}

export const COLOR_PRESETS: ColorPreset[] = [
  { key: 'blue', label: '经典蓝', lightPrimary: '234 72% 56%', darkPrimary: '234 86% 68%', accentFgLight: '234 62% 36%', accentFgDark: '234 85% 86%', previewHex: '#3a4ce4' },
  { key: 'indigo', label: '靛蓝紫', lightPrimary: '245 75% 59%', darkPrimary: '245 88% 72%', accentFgLight: '245 60% 38%', accentFgDark: '245 85% 88%', previewHex: '#5b43d6' },
  { key: 'emerald', label: '翡翠绿', lightPrimary: '160 84% 35%', darkPrimary: '160 70% 48%', accentFgLight: '160 84% 24%', accentFgDark: '160 65% 82%', previewHex: '#10b981' },
  { key: 'teal', label: '青碧色', lightPrimary: '184 86% 33%', darkPrimary: '184 75% 46%', accentFgLight: '184 85% 24%', accentFgDark: '184 70% 82%', previewHex: '#14b8a6' },
  { key: 'amber', label: '琥珀橙', lightPrimary: '25 95% 44%', darkPrimary: '28 95% 58%', accentFgLight: '25 90% 30%', accentFgDark: '28 92% 84%', previewHex: '#f59e0b' },
  { key: 'rose', label: '玫瑰红', lightPrimary: '346 77% 50%', darkPrimary: '346 85% 64%', accentFgLight: '346 72% 36%', accentFgDark: '346 82% 88%', previewHex: '#f43f5e' },
]

const STORAGE_KEY = 'datascope-appearance'
const THEME_KEY = 'datascope-theme'
export const DEFAULT_APPEARANCE: AppearanceState = {
  mode: 'system',
  colorKey: 'blue',
  radiusStyle: 'rounded',
  bgDecor: true,
}

function isHexColor(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v)
}

export function hexToHslParts(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break
      case g: h = (b - r) / d + 2; break
      default: h = (r - g) / d + 4; break
    }
    h *= 60
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}

export function getAppearance(): AppearanceState {
  const st: AppearanceState = { ...DEFAULT_APPEARANCE }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const p = JSON.parse(raw)
      if (p && typeof p === 'object') {
        if (p.mode === 'light' || p.mode === 'dark' || p.mode === 'system') st.mode = p.mode
        if (typeof p.colorKey === 'string' && (COLOR_PRESETS.some((c) => c.key === p.colorKey) || isHexColor(p.colorKey))) st.colorKey = p.colorKey
        if (p.radiusStyle === 'compact' || p.radiusStyle === 'standard' || p.radiusStyle === 'rounded') st.radiusStyle = p.radiusStyle
        if (typeof p.bgDecor === 'boolean') st.bgDecor = p.bgDecor
      }
    }
    const legacyTheme = window.localStorage.getItem(THEME_KEY)
    if (legacyTheme && (legacyTheme === 'light' || legacyTheme === 'dark' || legacyTheme === 'system')) {
      st.mode = legacyTheme
    }
  } catch {
    // ignore storage errors
  }
  return st
}

function isDarkMode(mode: ThemeMode): boolean {
  if (mode === 'dark') return true
  if (mode === 'light') return false
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

function syncVars(st: AppearanceState, dark: boolean) {
  const root = document.documentElement
  const preset = COLOR_PRESETS.find((c) => c.key === st.colorKey)
  let primaryTriple: string
  let accentFg: string
  let accentBg: string
  if (preset) {
    primaryTriple = dark ? preset.darkPrimary : preset.lightPrimary
    accentFg = dark ? preset.accentFgDark : preset.accentFgLight
    const hue = primaryTriple.split(' ')[0]
    accentBg = dark ? `${hue} 45% 22%` : `${hue} 64% 95%`
  } else if (isHexColor(st.colorKey)) {
    const { h, s } = hexToHslParts(st.colorKey)
    const sat = Math.min(92, Math.max(45, s))
    primaryTriple = dark ? `${h} ${sat}% 68%` : `${h} ${sat}% 45%`
    accentFg = dark ? `${h} 85% 86%` : `${h} 65% 32%`
    accentBg = dark ? `${h} 45% 22%` : `${h} 65% 95%`
  } else {
    const def = COLOR_PRESETS[0]
    primaryTriple = dark ? def.darkPrimary : def.lightPrimary
    accentFg = dark ? def.accentFgDark : def.accentFgLight
    accentBg = dark ? '234 45% 22%' : '234 64% 95%'
  }
  root.style.setProperty('--primary', primaryTriple)
  root.style.setProperty('--ring', primaryTriple)
  root.style.setProperty('--accent', accentBg)
  root.style.setProperty('--accent-foreground', accentFg)

  const { vars } = computeRadiusPlan(st.radiusStyle)
  Object.keys(vars).forEach((k) => root.style.setProperty(k, vars[k]))
}

export function applyAppearance(st: AppearanceState) {
  const root = document.documentElement
  const dark = isDarkMode(st.mode)
  if (root.classList.contains('dark') !== dark) root.classList.toggle('dark', dark)
  syncVars(st, dark)
  const noDecor = !st.bgDecor
  if (root.classList.contains('ds-no-decor') !== noDecor) root.classList.toggle('ds-no-decor', noDecor)
}

export function setAppearance(patch: Partial<AppearanceState>): AppearanceState {
  const next = { ...getAppearance(), ...patch }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    window.localStorage.setItem(THEME_KEY, next.mode)
  } catch {
    // ignore storage errors
  }
  applyAppearance(next)
  window.dispatchEvent(new CustomEvent('ds:appearance-changed', { detail: next }))
  return next
}

// Bootstrap once on startup. Keep CSS variables in sync with the dark class
// (e.g. toggled by useTheme button or legacy tests toggling documentElement.classList directly).
let bootstrapped = false
export function bootstrapAppearance() {
  if (bootstrapped || typeof document === 'undefined') return
  bootstrapped = true
  applyAppearance(getAppearance())
  if (typeof MutationObserver !== 'undefined') {
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes' && m.attributeName === 'class') {
          syncVars(getAppearance(), document.documentElement.classList.contains('dark'))
          break
        }
      }
    })
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  }
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY || e.key === THEME_KEY) {
      applyAppearance(getAppearance())
      window.dispatchEvent(new CustomEvent('ds:appearance-changed', { detail: getAppearance() }))
    }
  })
}

export function useAppearance(): [AppearanceState, (patch: Partial<AppearanceState>) => void] {
  const [state, setState] = useState<AppearanceState>(() => getAppearance())
  useEffect(() => {
    applyAppearance(state)
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent).detail
      setState(detail && typeof detail === 'object' ? detail : getAppearance())
    }
    window.addEventListener('ds:appearance-changed', onChange)
    return () => window.removeEventListener('ds:appearance-changed', onChange)
  }, [])
  const update = (patch: Partial<AppearanceState>) => {
    setState(setAppearance(patch))
  }
  return [state, update]
}
