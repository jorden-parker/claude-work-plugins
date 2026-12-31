import type { Progress } from '@/lib/api'

export type Mood = 'calm' | 'waiting' | 'busy' | 'proud' | 'asleep' | 'lost'

export const isAllDone = (progress?: Progress) => progress !== undefined && progress.total > 0 && progress.done === progress.total

export const moodOf = ({ progress, isArchived = false }: { progress?: Progress; isArchived?: boolean }): Mood => {
  if (isArchived) {
    return 'asleep'
  }
  if (progress === undefined || progress.total === 0) {
    return 'calm'
  }
  if (isAllDone(progress)) {
    return 'proud'
  }

  return progress.done === 0 ? 'waiting' : 'busy'
}

export type PaperShape = {
  /** Machine-readable kind for debugging/clarity */
  name: string
  /** Main body silhouette path */
  outline: string
  /** Subtle recessed face / panel / titlebar fill (darkened tint) */
  shade?: string
  /** Bright bevel / fold / metallic shutter accent (lightened tint) */
  shine?: string
  /** Crisp structural stroke seams, code lines, grooves, or prompt glyphs */
  lines?: string
  /** Optional subtle dark detail dots / hardware ports */
  dots?: { cx: number; cy: number; r: number; tone?: 'dark' | 'light' }[]
  /** Optional IC pins or side tabs drawn behind/integrated with the shell */
  pins?: string
  top: number
  faceY: number
  left: number
  right: number
}

export const PAPER_SHAPES: PaperShape[] = [
  {
    // 1. Terminal window: crisp rounded frame, top titlebar, 3 traffic dots, subtle `>_` mark
    name: 'terminal',
    outline: 'M13 14H51a4 4 0 0 1 4 4V60a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Z',
    shade: 'M13 14H51a4 4 0 0 1 4 4v5H9v-5a4 4 0 0 1 4-4Z',
    shine: 'M13 15H51a3 3 0 0 1 3 3v1H10v-1a3 3 0 0 1 3-3Z',
    lines: 'M9.5 23H54.5M14.5 55.5l2.5 2-2.5 2M19.5 59.5h4.5',
    dots: [
      { cx: 14.5, cy: 18.5, r: 1.25, tone: 'light' },
      { cx: 18.5, cy: 18.5, r: 1.25, tone: 'light' },
      { cx: 22.5, cy: 18.5, r: 1.25, tone: 'light' },
    ],
    top: 14,
    faceY: 38,
    left: 9,
    right: 55,
  },
  {
    // 2. Code / Markdown file: crisp dog-eared source sheet with fold shadow + indented code lines
    name: 'source-file',
    outline: 'M15 12H41L53 24V60a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4Z',
    shade: 'M41 24H53V26.5H43.5a2.5 2.5 0 0 1-2.5-2.5Z',
    shine: 'M41 12V21a3 3 0 0 0 3 3H53Z',
    lines: 'M17 20H33M17 54H28M21 58.5H39',
    top: 12,
    faceY: 37,
    left: 11,
    right: 53,
  },
  {
    // 3. Mechanical keycap: sculpted trapezoidal skirt + raised concave top dish
    name: 'keycap',
    outline: 'M14 16H50a4 4 0 0 1 3.9 3.2L56.8 59a4 4 0 0 1-3.9 5H11.1a4 4 0 0 1-3.9-5L10.1 19.2A4 4 0 0 1 14 16Z',
    shade: 'M8 55.5H56L56.8 59a4 4 0 0 1-3.9 5H11.1a4 4 0 0 1-3.9-5Z',
    shine: 'M17 19.5H47a4 4 0 0 1 4 4V51a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V23.5a4 4 0 0 1 4-4Z',
    lines: 'M17 19.5H47a4 4 0 0 1 4 4V51a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V23.5a4 4 0 0 1 4-4Z',
    top: 16,
    faceY: 36,
    left: 8,
    right: 56,
  },
  {
    // 4. Microchip / IC module: precision square silicon package with side leads + pin-1 mark
    name: 'microchip',
    outline: 'M17 16H47a4 4 0 0 1 4 4V58a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4Z',
    pins: 'M8.5 25H13M8.5 34H13M8.5 43H13M8.5 52H13M51 25H55.5M51 34H55.5M51 43H55.5M51 52H55.5',
    shade: 'M17 55.5H47a4 4 0 0 0 4-4V58a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V51.5a4 4 0 0 0 4 4Z',
    shine: 'M17 17H47a3 3 0 0 1 3 3v2H14v-2a3 3 0 0 1 3-3Z',
    lines: 'M18.5 21.5H45.5a2 2 0 0 1 2 2V54.5a2 2 0 0 1-2 2H18.5a2 2 0 0 1-2-2V23.5a2 2 0 0 1 2-2Z',
    dots: [{ cx: 21, cy: 24.5, r: 1.35, tone: 'light' }],
    top: 16,
    faceY: 38,
    left: 13,
    right: 51,
  },
  {
    // 5. Repo folder: crisp tabbed directory with beveled seam + branch bar
    name: 'repo-folder',
    outline: 'M13 18H26a3.5 3.5 0 0 1 2.8 1.4L32.2 24H51a4 4 0 0 1 4 4V60a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V22a4 4 0 0 1 4-4Z',
    shade: 'M9 24H51a4 4 0 0 1 4 4v2.5H9Z',
    shine: 'M13 19.5H25.5a2.5 2.5 0 0 1 2 1L29.5 23H10.5V22a2.5 2.5 0 0 1 2.5-2.5Z',
    lines: 'M9.5 29.5H54.5M15 58.5H31',
    top: 24,
    faceY: 43,
    left: 9,
    right: 55,
  },
  {
    // 6. Build cartridge / diskette: chamfered module with metallic shutter & grip ribs
    name: 'cartridge',
    outline: 'M14 14H46.5L54 21.5V60a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Z',
    shine: 'M20 14H43V25a2 2 0 0 1-2 2H22a2 2 0 0 1-2-2Z',
    shade: 'M35 16.5H39.5V24.5H35Z',
    lines: 'M20 14V25a2 2 0 0 0 2 2H41a2 2 0 0 0 2-2V14M16 58.5H48',
    dots: [{ cx: 14.5, cy: 18.5, r: 1.15, tone: 'dark' }],
    top: 14,
    faceY: 42,
    left: 10,
    right: 54,
  },
  {
    // 7. Commit / ticket card: sleek hardware-badge card with top slot + git commit nodes
    name: 'commit-card',
    outline: 'M16 12H48a4 4 0 0 1 4 4V60a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4Z',
    shade: 'M26 16.5H38a1.5 1.5 0 0 1 0 3H26a1.5 1.5 0 0 1 0-3Z',
    shine: 'M16 13H48a3 3 0 0 1 3 3v1.5H13V16a3 3 0 0 1 3-3Z',
    lines: 'M18 55.5H46M23.5 59.5H37',
    dots: [
      { cx: 18.5, cy: 55.5, r: 1.5, tone: 'light' },
      { cx: 45.5, cy: 55.5, r: 1.5, tone: 'light' },
    ],
    top: 12,
    faceY: 36,
    left: 12,
    right: 52,
  },
]

export type Eye = { x: number; size: number }

export type EyeStyle = {
  eyes: Eye[]
  visorWidth: number
  visorHeight: number
  visorRadius: number
}

export const EYE_PAIRS: Eye[][] = [
  [{ x: 25.5, size: 4.5 }, { x: 38.5, size: 4.5 }],
  [{ x: 25, size: 5 }, { x: 39, size: 5 }],
  [{ x: 26.5, size: 4 }, { x: 37.5, size: 4 }],
  [{ x: 32, size: 6.4 }],
  [{ x: 24.8, size: 4.6 }, { x: 39.2, size: 4.6 }],
]

export const numberFromSeed = (seed: string) => {
  let hash = 0x811c9dc5
  for (const letter of seed) {
    hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
  }
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x85ebca6b)

  return (hash ^ (hash >>> 13)) >>> 0
}

export const palTransitionName = (seed: string) => `pal-${numberFromSeed(seed)}`
