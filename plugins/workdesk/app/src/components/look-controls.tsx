'use client'

import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon, XIcon } from 'lucide-react'
import { useSyncExternalStore } from 'react'

import { PaperPal } from '@/components/paper-pal'
import { Button } from '@/components/ui/button'
import { changeLook } from '@/lib/change-look'
import { DEFAULT_LOOK, MODES, THEMES, listenToLook, readMode, readTheme, type Mode, type Theme } from '@/lib/look'

const MODE_ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon }
const SWATCH_TONES = ['amber', 'blue', 'red']

export const LookControls = () => {
  const theme = useSyncExternalStore(listenToLook, readTheme, () => DEFAULT_LOOK.theme)
  const mode = useSyncExternalStore(listenToLook, readMode, () => DEFAULT_LOOK.mode)

  return (
    <>
      <Button type="button" variant="outline" size="icon-sm" aria-label="Change the look" popoverTarget="look">
        <PaletteIcon />
      </Button>
      <div
        id="look"
        role="dialog"
        aria-label="Desk look and theme"
        popover="auto"
        className="look-drawer w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-4 text-popover-foreground"
      >
        <div className="grid grid-cols-1 gap-5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="font-heading text-sm font-semibold tracking-(--heading-tracking)">Look</h2>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Close"
              popoverTarget="look"
              popoverTargetAction="hide"
            >
              <XIcon />
            </Button>
          </div>
          <fieldset>
            <legend className="pb-2 font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
              Light or dark
            </legend>
            <div className="grid grid-cols-3 gap-1 rounded-md border border-border bg-muted p-1">
              {(Object.entries(MODES) as [Mode, string][]).map(([value, label]) => {
                const Icon = MODE_ICONS[value]

                return (
                  <label
                    key={value}
                    className="flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-sm px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-(--surface-shadow) has-checked:ring-1 has-checked:ring-border has-focus-visible:ring-3 has-focus-visible:ring-ring/50 pointer-coarse:min-h-10"
                  >
                    <input
                      type="radio"
                      name="mode"
                      value={value}
                      checked={mode === value}
                      onChange={event => changeLook({ mode: value }, event.currentTarget.parentElement!)}
                      className="sr-only"
                    />
                    <Icon aria-hidden className="size-3.5" />
                    {label}
                  </label>
                )
              })}
            </div>
          </fieldset>
          <fieldset>
            <legend className="pb-2 font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
              Desk
            </legend>
            <div className="grid grid-cols-1 gap-2">
              {(Object.entries(THEMES) as [Theme, (typeof THEMES)[Theme]][]).map(([value, { label, story }]) => (
                <label
                  key={value}
                  data-theme={value}
                  className="desk-swatch relative flex cursor-pointer items-end justify-between gap-3 overflow-hidden rounded-lg border border-border bg-background px-3 pt-3 text-foreground transition-colors hover:border-input has-checked:border-foreground has-checked:ring-1 has-checked:ring-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring"
                >
                  <input
                    type="radio"
                    name="theme"
                    value={value}
                    checked={theme === value}
                    onChange={event => changeLook({ theme: value }, event.currentTarget.parentElement!)}
                    className="sr-only"
                  />
                  <span className="grid min-w-0 gap-0.5 pb-3">
                    <span className="font-display text-base leading-tight font-semibold tracking-(--heading-tracking)">{label}</span>
                    <span className="text-xs text-muted-foreground">{story}</span>
                  </span>
                  <span aria-hidden className="flex shrink-0 items-end gap-1">
                    {SWATCH_TONES.map(tone => (
                      <PaperPal key={tone} seed={`${value}-${tone}`} tone={tone} costume={value} className="h-11" />
                    ))}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
    </>
  )
}
