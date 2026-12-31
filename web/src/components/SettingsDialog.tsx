import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Switch, Button, cn } from './ui'
import { Check, Palette, Sparkles, Square, SunMoon } from 'lucide-react'
import { COLOR_PRESETS, DEFAULT_APPEARANCE, ThemeMode, useAppearance, setAppearance } from '../lib/appearance'
import type { RadiusStyle } from '../lib/radius'

const MODE_OPTIONS: { value: ThemeMode; label: string; desc: string }[] = [
  { value: 'system', label: '跟随系统', desc: '随系统自动深浅切换' },
  { value: 'light', label: '浅色模式', desc: '明亮通透的界面配色' },
  { value: 'dark', label: '深色模式', desc: '暗色低眩光的界面配色' },
]

const RADIUS_OPTIONS: { value: RadiusStyle; label: string; desc: string }[] = [
  { value: 'compact', label: '紧凑方正', desc: '面板 10px · 控件更利落' },
  { value: 'standard', label: '标准均衡', desc: '面板 14px · 日常通用' },
  { value: 'rounded', label: '圆润柔和', desc: '面板 16px · 更大圆角' },
]

function isValidHex(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v.trim())
}

function SettingsBody() {
  const [app, update] = useAppearance()
  const [hexDraft, setHexDraft] = useState(app.colorKey.startsWith('#') ? app.colorKey : '')

  useEffect(() => {
    setHexDraft(app.colorKey.startsWith('#') ? app.colorKey : '')
  }, [app.colorKey])

  return (
    <div className="space-y-5 py-1">
      {/* 深浅色模式 */}
      <section className="space-y-2" data-testid="settings-section-mode">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <SunMoon className="h-3.5 w-3.5" />外观模式
        </div>
        <div className="grid grid-cols-3 gap-2">
          {MODE_OPTIONS.map((opt) => {
            const active = app.mode === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => update({ mode: opt.value })}
                data-testid={`settings-mode-${opt.value}`}
                className={cn(
                  'rounded-[var(--r-dialog-ctrl)] border px-3 py-2.5 text-left transition-colors',
                  active ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary' : 'border-border bg-card/50 hover:bg-accent/60',
                )}
              >
                <div className="flex items-center justify-between text-sm font-medium">
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 text-primary" />}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{opt.desc}</div>
              </button>
            )
          })}
        </div>
      </section>

      {/* 主题色 */}
      <section className="space-y-2.5" data-testid="settings-section-color">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5"><Palette className="h-3.5 w-3.5" />主题色</span>
          <span className="text-[11px] font-normal">主按钮、选中态、强调色同步生效</span>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {COLOR_PRESETS.map((c) => {
            const active = app.colorKey === c.key
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => update({ colorKey: c.key })}
                title={c.label}
                data-testid={`settings-color-${c.key}`}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-[var(--r-dialog-ctrl)] border py-2 text-xs transition-colors',
                  active ? 'border-primary bg-primary/8 ring-1 ring-primary' : 'border-border hover:bg-accent/60',
                )}
              >
                <span
                  className="flex h-6 w-6 items-center justify-center rounded-full text-white shadow-sm"
                  style={{ backgroundColor: c.previewHex }}
                >
                  {active && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="text-[11px]">{c.label}</span>
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2 pt-1">
          <label className="flex h-9 w-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border bg-card" title="自定义主题色">
            <input
              type="color"
              aria-label="自定义主题色选择器"
              data-testid="settings-custom-color"
              className="h-12 w-14 cursor-pointer border-0 bg-transparent p-0"
              value={app.colorKey.startsWith('#') ? app.colorKey : COLOR_PRESETS[0].previewHex}
              onChange={(e) => update({ colorKey: e.target.value })}
            />
          </label>
          <Input
            className="h-9 flex-1 font-mono text-xs"
            placeholder="输入十六进制颜色，如 #2563eb"
            value={hexDraft}
            onChange={(e) => {
              const v = e.target.value
              setHexDraft(v)
              if (isValidHex(v)) update({ colorKey: v.trim() })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isValidHex(hexDraft)) update({ colorKey: hexDraft.trim() })
            }}
            data-testid="settings-color-hex"
          />
          {hexDraft && !isValidHex(hexDraft) && (
            <span className="text-xs text-destructive">格式应为 #RRGGBB</span>
          )}
        </div>
      </section>

      {/* 圆角风格 */}
      <section className="space-y-2" data-testid="settings-section-radius">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5"><Square className="h-3.5 w-3.5" />圆角风格</span>
          <span className="text-[11px] font-normal">嵌套内圆角按同心圆分段规则同步计算</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {RADIUS_OPTIONS.map((opt) => {
            const active = app.radiusStyle === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => update({ radiusStyle: opt.value })}
                data-testid={`settings-radius-${opt.value}`}
                className={cn(
                  'rounded-[var(--r-dialog-ctrl)] border px-3 py-2.5 text-left transition-colors',
                  active ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'border-border bg-card/50 hover:bg-accent/60',
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{opt.label}</span>
                  <span
                    className={cn('inline-block h-4 w-4 border-2 border-primary bg-primary/20', opt.value === 'compact' ? 'rounded-[3px]' : opt.value === 'standard' ? 'rounded-[5px]' : 'rounded-[8px]')}
                  />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">{opt.desc}</div>
              </button>
            )
          })}
        </div>
      </section>

      {/* 背景光斑装饰 */}
      <section className="flex items-center justify-between rounded-[var(--r-dialog-card)] border bg-card/50 px-3 py-2.5">
        <div className="flex items-center gap-2 text-sm">
          <Sparkles className="h-4 w-4 text-primary" />
          <div>
            <div className="font-medium">背景光斑装饰</div>
            <div className="text-xs text-muted-foreground">在背景显示柔和渐变光斑，关闭后使用纯色渐变背景</div>
          </div>
        </div>
        <Switch checked={app.bgDecor} onCheckedChange={(v) => update({ bgDecor: v })} data-testid="settings-bg-decor" />
      </section>
    </div>
  )
}

export default function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="settings-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Palette className="h-4 w-4 text-primary" />界面外观设置</DialogTitle>
          <DialogDescription>自定义主题色、深浅色模式、圆角风格与背景装饰。设置即时生效并保存在本机浏览器中，所有界面元素自动适配深色/浅色模式。</DialogDescription>
        </DialogHeader>
        {open && <SettingsBody />}
        <DialogFooter className="items-center justify-between sm:justify-between">
          <ResetButton />
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="settings-close">完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ResetButton() {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        setAppearance({ ...DEFAULT_APPEARANCE })
      }}
      data-testid="settings-reset"
    >
      恢复默认外观
    </Button>
  )
}
