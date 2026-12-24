export type Mode = 'light' | 'dark' | 'system'

export const MODES: Record<Mode, string> = { light: 'Light', dark: 'Dark', system: 'System' }

export const THEMES = {
  studio: { label: 'Studio', story: 'Black, white and a grid' },
  notebook: { label: 'Notebook', story: 'Cream paper and fountain ink' },
  blueprint: { label: 'Blueprint', story: 'A drafting table, hard hats on' },
  arcade: { label: 'Arcade', story: 'Pixels, phosphor and antennae' },
  candy: { label: 'Candy', story: 'Two-ink print, cherry on top' },
}

export type Theme = keyof typeof THEMES

export type Look = { theme: Theme; mode: Mode }

export const DEFAULT_LOOK: Look = { theme: 'studio', mode: 'system' }

const STORAGE_KEYS = { theme: 'workdesk-theme', mode: 'workdesk-mode' }

export const APPLY_SAVED_LOOK_SCRIPT = `(function(){var r=document.documentElement,g=function(k,o,d){try{var v=localStorage.getItem(k);return o.indexOf(v)<0?d:v}catch(e){return d}};r.setAttribute('data-theme',g(${JSON.stringify(STORAGE_KEYS.theme)},${JSON.stringify(Object.keys(THEMES))},${JSON.stringify(DEFAULT_LOOK.theme)}));r.setAttribute('data-mode',g(${JSON.stringify(STORAGE_KEYS.mode)},${JSON.stringify(Object.keys(MODES))},${JSON.stringify(DEFAULT_LOOK.mode)}))})()`

const listeners = new Set<() => void>()

export const listenToLook = (listener: () => void) => {
  listeners.add(listener)

  return () => void listeners.delete(listener)
}

const root = () => document.documentElement

export const readTheme = () => (root().getAttribute('data-theme') ?? DEFAULT_LOOK.theme) as Theme
export const readMode = () => (root().getAttribute('data-mode') ?? DEFAULT_LOOK.mode) as Mode

export const applyLook = (look: Partial<Look>) => {
  for (const [part, value] of Object.entries(look) as [keyof Look, string][]) {
    root().setAttribute(`data-${part}`, value)
    try {
      localStorage.setItem(STORAGE_KEYS[part], value)
    } catch {
      // Storage may be blocked in sandboxed or private contexts.
    }
  }
  listeners.forEach(listener => listener())
}

export const isDarkNow = () => {
  const mode = readMode()

  return mode === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : mode === 'dark'
}
