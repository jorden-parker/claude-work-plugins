import type { CSSProperties } from 'react'

const PIECE_CLASSES = ['bg-ds-amber-700', 'bg-ds-blue-700', 'bg-ds-green-700', 'bg-ds-purple-700', 'bg-ds-red-700', 'bg-foreground']

const pieces = Array.from({ length: 48 }, (_, position) => ({
  className: PIECE_CLASSES[position % PIECE_CLASSES.length],
  style: {
    left: `${(position * 61.8) % 100}%`,
    '--fall-delay': `${(position * 37) % 600}ms`,
    '--fall-drift': `${((position * 53) % 160) - 80}px`,
    '--fall-turn': `${((position * 97) % 900) - 450}deg`,
  } as CSSProperties,
}))

export const PaperConfetti = () => (
  <div aria-hidden data-part="confetti" className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
    {pieces.map(({ className, style }, position) => (
      <span key={position} className={`confetti-piece ${className}`} style={style} />
    ))}
  </div>
)
