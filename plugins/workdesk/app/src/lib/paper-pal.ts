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
  outline: string
  shade?: string
  shine?: string
  lines?: string
  top: number
  faceY: number
  left: number
  right: number
}

export const PAPER_SHAPES: PaperShape[] = [
  {
    outline: 'M15 14H41L53 26V62a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Z',
    shine: 'M41 14V23a3 3 0 0 0 3 3H53Z',
    top: 14,
    faceY: 38,
    left: 11,
    right: 53,
  },
  {
    outline: 'M20 10H44a3 3 0 0 1 3 3V66l-5-5-5 5-5-5-5 5-5-5-5 5V13a3 3 0 0 1 3-3Z',
    lines: 'M23 18H41M23 54H35',
    top: 10,
    faceY: 32,
    left: 17,
    right: 47,
  },
  {
    outline: 'M14 19H26a4 4 0 0 1 3 1.4L33 25H50a4 4 0 0 1 4 4V62a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V23a4 4 0 0 1 4-4Z',
    shade: 'M10 31H54V29a4 4 0 0 0-4-4H10Z',
    top: 25,
    faceY: 45,
    left: 10,
    right: 54,
  },
  {
    outline: 'M12 28H52a5 5 0 0 1 5 5V61a5 5 0 0 1-5 5H12a5 5 0 0 1-5-5V33a5 5 0 0 1 5-5Z',
    lines: 'M7 35H57',
    top: 28,
    faceY: 47,
    left: 7,
    right: 57,
  },
  {
    outline: 'M17 17H47a5 5 0 0 1 5 5V61a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V22a5 5 0 0 1 5-5Z',
    shade: 'M12 22a5 5 0 0 1 5-5H20V66H17a5 5 0 0 1-5-5Z',
    top: 17,
    faceY: 38,
    left: 12,
    right: 52,
  },
  {
    outline: 'M12 22H52a2 2 0 0 1 2 2V54L42 66H12a2 2 0 0 1-2-2V24a2 2 0 0 1 2-2Z',
    shine: 'M54 54H45a3 3 0 0 0-3 3V66Z',
    top: 22,
    faceY: 41,
    left: 10,
    right: 54,
  },
  {
    outline: 'M22 8H42a11 11 0 0 1 11 11V62a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V19A11 11 0 0 1 22 8Z',
    lines: 'M19 56H45M19 61H35',
    top: 8,
    faceY: 32,
    left: 11,
    right: 53,
  },
]

export type Eye = { x: number; size: number }

export const EYE_PAIRS: Eye[][] = [
  [{ x: 25, size: 5.5 }, { x: 39, size: 5.5 }],
  [{ x: 26.5, size: 4.5 }, { x: 37.5, size: 4.5 }],
  [{ x: 25, size: 6.5 }, { x: 38.5, size: 4.5 }],
  [{ x: 32, size: 8 }],
  [{ x: 26, size: 6 }, { x: 38, size: 6 }],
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
