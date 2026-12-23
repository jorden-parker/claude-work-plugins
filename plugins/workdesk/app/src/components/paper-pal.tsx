'use client'

import { useSyncExternalStore, type ReactNode } from 'react'

import { DEFAULT_LOOK, listenToLook, readTheme, type Theme } from '@/lib/look'
import { EYE_PAIRS, PAPER_SHAPES, numberFromSeed, type Eye, type Mood } from '@/lib/paper-pal'
import { cn } from '@/lib/utils'

const TONE_CLASSES: Record<string, string> = {
  amber: 'text-ds-amber-700',
  blue: 'text-ds-blue-700',
  violet: 'text-ds-purple-700',
  red: 'text-ds-red-700',
}

const mouthOf = (mood: Mood, y: number) =>
  ({
    calm: `M28 ${y}q4 3.5 8 0`,
    waiting: `M29 ${y + 1}h6`,
    busy: `M26.5 ${y - 0.5}q5.5 6 11 0`,
    proud: `M25 ${y - 1}h14a7 7 0 0 1-14 0Z`,
    asleep: `M30.5 ${y + 1}a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0`,
    lost: `M26 ${y + 1.5}q3-4 6-1t6-1`,
  })[mood]

const Glasses = ({ eyes, y }: { eyes: Eye[]; y: number }) => (
  <g className="fill-none stroke-pal-ink" strokeWidth="1.8" strokeLinecap="round">
    {eyes.map(({ x, size }) => (
      <circle key={x} cx={x} cy={y} r={size + 1.4} />
    ))}
  </g>
)

const HardHat = () => (
  <g>
    <path d="M-14 1a14 13 0 0 1 28 0Z" fill="#ffd23f" />
    <path d="M-3.5-11.5V0M3.5-11.5V0" className="stroke-black/25" strokeWidth="2" />
    <path d="M-18 1H18" stroke="#ffd23f" strokeWidth="4" strokeLinecap="round" />
  </g>
)

const Antennae = () => (
  <g>
    <path d="M-8 0V-6h-4v-5M8 0V-6h4v-5" className="fill-none stroke-foreground" strokeWidth="2.6" />
    <path d="M-15-16h6v6h-6ZM9-16h6v6H9Z" className="fill-ds-red-700" />
  </g>
)

const Cherry = () => (
  <g>
    <path d="M1-6C1-13 5-17 11-18" className="fill-none stroke-ds-green-700" strokeWidth="2.4" strokeLinecap="round" />
    <circle cy="-4" r="7" className="fill-ds-red-700" />
    <circle cx="-2.4" cy="-6.4" r="1.7" className="fill-white/80" />
  </g>
)

const HEADGEAR: Partial<Record<Theme, () => ReactNode>> = { blueprint: HardHat, arcade: Antennae, candy: Cherry }

type PaperPalProps = {
  seed: string
  tone?: string
  mood?: Mood
  isWatching?: boolean
  costume?: Theme
  className?: string
}

export const PaperPal = ({ seed, tone, mood = 'calm', isWatching = false, costume, className }: PaperPalProps) => {
  const deskTheme = useSyncExternalStore(listenToLook, readTheme, () => DEFAULT_LOOK.theme)
  const wornTheme = costume ?? deskTheme
  const Headgear = HEADGEAR[wornTheme]
  const pick = numberFromSeed(seed)
  const shape = PAPER_SHAPES[pick % PAPER_SHAPES.length]
  const eyes = EYE_PAIRS[(pick >>> 8) % EYE_PAIRS.length]
  const isAsleep = mood === 'asleep'
  const { top, faceY, left, right } = shape

  return (
    <svg
      viewBox="0 0 64 78"
      aria-hidden="true"
      data-mood={mood}
      data-blink={(pick >>> 16) % 4}
      data-gaze={isWatching && !isAsleep ? '' : undefined}
      className={cn('pal aspect-[64/78] h-10 shrink-0 overflow-visible', (tone !== undefined && TONE_CLASSES[tone]) || 'text-ds-gray-600', className)}
    >
      {isAsleep ? null : (
        <path d="M25 64V76.5h-4M39 64V76.5h4" className="fill-none stroke-foreground" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      )}
      <g transform={isAsleep ? 'translate(0 12)' : undefined}>
        <g className="pal-body">
          {mood === 'proud' ? (
            <path
              d={`M${left + 1} ${faceY + 10}L${left - 7} ${faceY - 2}M${right - 1} ${faceY + 10}L${right + 7} ${faceY - 2}`}
              className="stroke-foreground"
              strokeWidth="3"
              strokeLinecap="round"
            />
          ) : null}
          <path d={shape.outline} fill="currentColor" strokeLinejoin="round" />
          {shape.shade === undefined ? null : <path d={shape.shade} className="fill-black/20" />}
          {shape.shine === undefined ? null : <path d={shape.shine} className="fill-white/50" />}
          {shape.lines === undefined ? null : <path d={shape.lines} className="stroke-black/25" strokeWidth="2.5" strokeLinecap="round" />}
          {isAsleep ? (
            eyes.map(({ x, size }) => (
              <path
                key={x}
                d={`M${x - size + 0.5} ${faceY}q${size - 0.5} ${size - 0.5} ${size * 2 - 1} 0`}
                className="fill-none stroke-pal-ink"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            ))
          ) : (
            <g className="pal-eyes">
              {eyes.map(({ x, size }) => (
                <circle key={x} cx={x} cy={faceY} r={size} className="fill-white" />
              ))}
              <g className="pal-pupils">
                {eyes.map(({ x, size }) => (
                  <circle key={x} cx={x} cy={faceY} r={size * 0.52} className="fill-pal-ink" />
                ))}
              </g>
            </g>
          )}
          {wornTheme === 'notebook' ? <Glasses eyes={eyes} y={faceY} /> : null}
          <path
            d={mouthOf(mood, faceY + 12)}
            className={cn('stroke-pal-ink', mood === 'proud' ? 'fill-pal-ink' : 'fill-none')}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {mood === 'proud' ? (
            <g data-part="hat" transform={`translate(32 ${top + 2}) rotate(-8)`}>
              <path d="M-9 0L0-18L9 0Z" className="fill-ds-green-700" strokeLinejoin="round" />
              <path d="M-6.5-5L5-8M-3.5-11L2.5-13" className="stroke-white" strokeWidth="2" />
              <circle cy="-18.5" r="3" className="fill-white stroke-ds-green-700" strokeWidth="1" />
            </g>
          ) : Headgear === undefined ? null : (
            <g transform={`translate(32 ${top + 1})`}>
              <Headgear />
            </g>
          )}
        </g>
      </g>
    </svg>
  )
}
