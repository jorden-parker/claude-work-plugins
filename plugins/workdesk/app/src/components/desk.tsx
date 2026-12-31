'use client'

import { useId, type ReactNode } from 'react'

import { changeLook } from '@/lib/change-look'
import { isDarkNow } from '@/lib/look'
import { cn } from '@/lib/utils'

export const DeskLamp = ({ className }: { className?: string }) => {
  const lampLightId = useId()
  const shadeSheenId = useId()

  return (
    <button
      type="button"
      aria-label="Desk lamp: switch between light and dark"
      title="Switch between light and dark"
      onClick={event => changeLook({ mode: isDarkNow() ? 'light' : 'dark' }, event.currentTarget)}
      className={cn(
        'desk-lamp aspect-[110/150] shrink-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring',
        className,
      )}
    >
      <svg viewBox="0 0 110 150" aria-hidden="true" className="h-full overflow-visible">
        <defs>
          <linearGradient id={lampLightId} x1="0.52" y1="0" x2="0.38" y2="1">
            <stop offset="0%" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.42]" />
            <stop offset="65%" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.12]" />
            <stop offset="100%" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.01]" />
          </linearGradient>
          <linearGradient id={shadeSheenId} x1="0.2" y1="0" x2="0.8" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Warm architectural cone of light in dark mode */}
        <path d="M12 48L51 62L36 150H-98Z" fill={`url(#${lampLightId})`} className="lamp-light" />

        {/* Articulated Dieter Rams / Vercel drafting lamp */}
        <g className="lamp-arm">
          {/* Twin-bar precision lower arm */}
          <path d="M82 141L95 85M88 141L101 86" className="fill-none stroke-foreground" strokeWidth="2.4" strokeLinecap="round" />
          {/* Upper boom arm + spring tension rod */}
          <path d="M98 84L49 38" className="fill-none stroke-foreground" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M93 83L54 44" className="fill-none stroke-foreground/45" strokeWidth="1.2" strokeLinecap="round" />

          {/* Machined elbow joint */}
          <circle cx="98" cy="84" r="5.5" className="fill-background stroke-foreground" strokeWidth="2.4" />
          <circle cx="98" cy="84" r="1.8" className="fill-foreground" />

          {/* Shade neck knuckle */}
          <circle cx="49" cy="38" r="3.6" className="fill-background stroke-foreground" strokeWidth="2.2" />

          {/* Precision architectural drafting shade */}
          <path
            d="M11 47.5L26 29.5C32 23 41 21.5 48.5 26.5C56 31.5 58 41 54.5 50L51 62Z"
            className="fill-foreground stroke-foreground"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M11 47.5L26 29.5C32 23 41 21.5 48.5 26.5C56 31.5 58 41 54.5 50L51 62Z"
            fill={`url(#${shadeSheenId})`}
          />
          {/* Crisp metallic top vent / bevel highlight */}
          <path d="M29 31.5C34 26.5 41 25.5 46.5 29" className="fill-none stroke-background/35" strokeWidth="1.5" strokeLinecap="round" />
          {/* Rim opening ellipse */}
          <path d="M11 47.5L51 62" className="fill-none stroke-background/45" strokeWidth="1.4" strokeLinecap="round" />

          {/* Glowing bulb */}
          <path d="M22.5 52.2a8.2 8.2 0 0 0 15.6 5.6Z" className="fill-muted-foreground dark:fill-ds-amber-700" />
        </g>

        {/* Weighted flat precision plinth base (stays grounded while arm subtly pivots) */}
        <path
          d="M65 148.5H105V145.5a4 4 0 0 0-4-4H69a4 4 0 0 0-4 4Z"
          className="fill-background stroke-foreground"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <rect x="81" y="137.5" width="8" height="4.5" rx="1.5" className="fill-foreground" />
        <circle cx="72" cy="145" r="1.4" className="fill-muted-foreground dark:fill-ds-amber-700" />
      </svg>
    </button>
  )
}

const Cross = ({ className }: { className: string }) => <span aria-hidden className={cn('desk-cross max-wide:hidden', className)} />

export const Desk = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className="desk @container/desk relative -mx-4 -mt-6 border-b border-border px-4 sm:-mx-6 sm:-mt-8 sm:px-6">
    <div className={className}>{children}</div>
    <Cross className="-bottom-1.5 -left-1.5" />
    <Cross className="-right-1.5 -bottom-1.5" />
  </div>
)
