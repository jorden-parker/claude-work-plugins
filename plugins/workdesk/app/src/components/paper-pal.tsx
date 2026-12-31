'use client'

import { useId, useSyncExternalStore, type ReactNode } from 'react'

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
    calm: `M28.5 ${y}q3.5 3 7 0`,
    waiting: `M28.5 ${y + 1}h7`,
    busy: `M27.5 ${y - 0.3}q4.5 4.8 9 0`,
    proud: `M26 ${y - 0.8}h12a6 5.6 0 0 1-12 0Z`,
    asleep: `M30.4 ${y + 1}h3.2`,
    lost: `M27 ${y + 1.2}q2.5-3.2 5-0.8t5-0.8`,
  })[mood]

const Glasses = ({ eyes, y }: { eyes: Eye[]; y: number }) => {
  if (eyes.length === 1) {
    const [{ x, size }] = eyes
    const r = size + 1.7

    return (
      <g className="fill-none stroke-foreground" strokeWidth="1.7" strokeLinecap="round">
        <circle cx={x} cy={y} r={r} />
        <path d={`M${x + r} ${y}h5`} />
      </g>
    )
  }
  const [left, right] = eyes
  const rLeft = left.size + 1.5
  const rRight = right.size + 1.5

  return (
    <g className="fill-none stroke-foreground" strokeWidth="1.7" strokeLinecap="round">
      <circle cx={left.x} cy={y} r={rLeft} />
      <circle cx={right.x} cy={y} r={rRight} />
      <path d={`M${left.x + rLeft} ${y}Q32 ${y - 1.8} ${right.x - rRight} ${y}`} />
      <path d={`M${left.x - rLeft} ${y}h-2.5M${right.x + rRight} ${y}h2.5`} />
    </g>
  )
}

const HardHat = () => (
  <g>
    <path d="M-13.5 1a13.5 12 0 0 1 27 0Z" fill="#ffd23f" stroke="#171717" strokeOpacity="0.35" strokeWidth="1.2" />
    <path d="M-3.5-10.6V0.5H3.5V-10.6a7 7 0 0 0-7 0Z" fill="#ffe484" />
    <path d="M-3.5-10.5V0.5M3.5-10.5V0.5" className="stroke-pal-ink/30" strokeWidth="1.2" />
    <path d="M-17 1.2H17" stroke="#ffd23f" strokeWidth="3.6" strokeLinecap="round" />
    <path d="M-16.5 2.4H16.5" className="stroke-pal-ink/25" strokeWidth="1" strokeLinecap="round" />
  </g>
)

const Antennae = () => (
  <g>
    <path d="M-8 1V-5.5h-3.5v-5.5M8 1V-5.5h3.5v-5.5" className="fill-none stroke-foreground" strokeWidth="2.3" strokeLinecap="square" />
    <rect x="-14.5" y="-16" width="6" height="6" rx="1" className="fill-ds-red-700" />
    <rect x="8.5" y="-16" width="6" height="6" rx="1" className="fill-ds-red-700" />
    <rect x="-13" y="-14.5" width="2" height="2" className="fill-white/80" />
    <rect x="10" y="-14.5" width="2" height="2" className="fill-white/80" />
  </g>
)

const Cherry = () => (
  <g>
    <path d="M0.5-6C0.5-12.5 4.8-16.5 10.5-17.5" className="fill-none stroke-ds-green-700" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M5.5-15c2.2-2.6 5.6-2.8 7.2-0.6c-2.2 1.8-5.1 2.2-7.2 0.6Z" className="fill-ds-green-700" />
    <circle cy="-4.5" r="6.5" className="fill-ds-red-700" />
    <circle cx="-2.2" cy="-6.8" r="1.7" className="fill-white/85" />
    <circle cx="-0.4" cy="-8.6" r="0.7" className="fill-white/75" />
  </g>
)

const HEADGEAR: Partial<Record<Theme, () => ReactNode>> = { blueprint: HardHat, arcade: Antennae, candy: Cherry }

const visorBoundsOf = (eyes: Eye[], y: number) => {
  if (eyes.length === 1) {
    const [{ x, size }] = eyes
    const w = size * 2 + 7.5
    const h = size * 2 + 4.4

    return { x: x - w / 2, y: y - h / 2, width: w, height: h, rx: h / 2 }
  }
  const left = eyes[0]
  const right = eyes[eyes.length - 1]
  const maxR = Math.max(left.size, right.size)
  const padX = 4.2
  const x = left.x - left.size - padX
  const width = right.x + right.size + padX - x
  const height = maxR * 2 + 4.4

  return { x, y: y - height / 2, width, height, rx: height / 2 }
}

type PaperPalProps = {
  seed: string
  tone?: string
  mood?: Mood
  isWatching?: boolean
  costume?: Theme
  className?: string
}

export const PaperPal = ({ seed, tone, mood = 'calm', isWatching = false, costume, className }: PaperPalProps) => {
  const sheenId = useId()
  const deskTheme = useSyncExternalStore(listenToLook, readTheme, () => DEFAULT_LOOK.theme)
  const wornTheme = costume ?? deskTheme
  const Headgear = HEADGEAR[wornTheme]
  const pick = numberFromSeed(seed)
  const shape = PAPER_SHAPES[pick % PAPER_SHAPES.length]
  const eyes = EYE_PAIRS[(pick >>> 8) % EYE_PAIRS.length]
  const isAsleep = mood === 'asleep'
  const { top, faceY, left, right } = shape
  const visor = visorBoundsOf(eyes, faceY)

  return (
    <svg
      viewBox="0 0 64 78"
      aria-hidden="true"
      data-mood={mood}
      data-blink={(pick >>> 16) % 4}
      data-gaze={isWatching && !isAsleep ? '' : undefined}
      className={cn(
        'pal aspect-[64/78] h-10 shrink-0 overflow-visible',
        (tone !== undefined && TONE_CLASSES[tone]) || 'text-ds-gray-600',
        className,
      )}
    >
      <defs>
        <linearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
          <stop offset="46%" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.14" />
        </linearGradient>
      </defs>

      {/* Grounded figurine contact shadow */}
      <ellipse cx="32" cy="75.8" rx={isAsleep ? 19 : 15} ry="2" className="fill-foreground/12 dark:fill-black/55" />

      {/* Precision figurine legs & grounded shoe pads */}
      {isAsleep ? null : (
        <g className="fill-none stroke-foreground" strokeLinecap="round" strokeLinejoin="round">
          <path d="M25.5 61.5V72.8M38.5 61.5V72.8" strokeWidth="3.2" />
          <path d="M20.5 74.2h6.5M37 74.2h6.5" strokeWidth="3.2" />
        </g>
      )}

      <g transform={isAsleep ? 'translate(0 10.5)' : undefined}>
        <g className="pal-body">
          {/* Celebratory raised dev-bot arms on proud */}
          {mood === 'proud' ? (
            <g className="fill-none stroke-foreground" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={`M${left + 0.5} ${faceY + 7}Q${left - 5} ${faceY + 3} ${left - 6.5} ${faceY - 4}`} />
              <path d={`M${right - 0.5} ${faceY + 7}Q${right + 5} ${faceY + 3} ${right + 6.5} ${faceY - 4}`} />
              <circle cx={left - 6.5} cy={faceY - 4.5} r="1.4" className="fill-foreground stroke-none" />
              <circle cx={right + 6.5} cy={faceY - 4.5} r="1.4" className="fill-foreground stroke-none" />
            </g>
          ) : null}

          {/* Optional IC leads / hardware pins */}
          {shape.pins === undefined ? null : (
            <path d={shape.pins} className="fill-none stroke-foreground/65" strokeWidth="2.2" strokeLinecap="round" />
          )}

          {/* Base silhouette fill + tactile sheen overlay + crisp architectural contour */}
          <path d={shape.outline} fill="currentColor" strokeLinejoin="round" />
          <path d={shape.outline} fill={`url(#${sheenId})`} strokeLinejoin="round" />
          {shape.shade === undefined ? null : <path d={shape.shade} className="fill-pal-ink/20" />}
          {shape.shine === undefined ? null : <path d={shape.shine} className="fill-white/40" />}
          {shape.lines === undefined ? null : (
            <path d={shape.lines} className="fill-none stroke-pal-ink/28" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          )}
          {shape.dots?.map(({ cx, cy, r, tone: dotTone }, index) => (
            <circle
              key={index}
              cx={cx}
              cy={cy}
              r={r}
              className={dotTone === 'light' ? 'fill-white/65' : 'fill-pal-ink/35'}
            />
          ))}
          <path
            d={shape.outline}
            className="fill-none stroke-foreground/22 dark:stroke-white/24"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />

          {/* Precision dark-glass bot visor */}
          <rect
            x={visor.x}
            y={visor.y}
            width={visor.width}
            height={visor.height}
            rx={visor.rx}
            className="fill-pal-ink/90 stroke-white/22"
            strokeWidth="1"
          />

          {/* Eyes inside visor */}
          {isAsleep ? (
            <g>
              {eyes.map(({ x, size }) => (
                <path
                  key={x}
                  d={`M${x - size + 1} ${faceY - 0.2}q${size - 1} ${Math.min(size * 0.65, 3.2)} ${(size - 1) * 2} 0`}
                  className="fill-none stroke-white/85"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              ))}
              {/* Quiet standby dot */}
              <circle cx={visor.x + visor.width - 3.6} cy={visor.y + 3.4} r="1" className="fill-white/45" />
            </g>
          ) : (
            <g className="pal-eyes">
              {eyes.map(({ x, size }) => (
                <circle key={x} cx={x} cy={faceY} r={size} className="fill-white" />
              ))}
              <g className="pal-pupils">
                {eyes.map(({ x, size }) => {
                  const pupilR = size * 0.56
                  const glintR = Math.max(0.95, size * 0.22)

                  return (
                    <g key={x}>
                      <circle cx={x} cy={faceY} r={pupilR} className="fill-pal-ink" />
                      <circle cx={x - pupilR * 0.38} cy={faceY - pupilR * 0.38} r={glintR} className="fill-white" />
                      <circle cx={x + pupilR * 0.36} cy={faceY + pupilR * 0.36} r={glintR * 0.48} className="fill-white/70" />
                    </g>
                  )
                })}
              </g>
            </g>
          )}

          {wornTheme === 'notebook' ? <Glasses eyes={eyes} y={faceY} /> : null}

          {/* Clean geometric mouth expression */}
          <path
            d={mouthOf(mood, faceY + (eyes.length === 1 ? 11.8 : 10.6))}
            className={cn('stroke-pal-ink', mood === 'proud' ? 'fill-pal-ink' : 'fill-none')}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Festive party hat ONLY for proud; theme headgear otherwise */}
          {mood === 'proud' ? (
            <g data-part="hat" transform={`translate(32 ${top + 1.5}) rotate(-7)`}>
              <path d="M-8.5 0L0-17.5L8.5 0Z" className="fill-ds-green-700" strokeLinejoin="round" />
              <path d="M-6-5L4.5-7.8M-3.2-10.8L2.3-12.5" className="stroke-white/95" strokeWidth="1.9" strokeLinecap="round" />
              <path d="M-9 0H9" className="stroke-white/90" strokeWidth="2" strokeLinecap="round" />
              <circle cy="-18" r="2.8" className="fill-white stroke-ds-green-700" strokeWidth="1.1" />
            </g>
          ) : Headgear === undefined ? null : (
            <g transform={`translate(32 ${top + 0.5})`}>
              <Headgear />
            </g>
          )}
        </g>
      </g>
    </svg>
  )
}
