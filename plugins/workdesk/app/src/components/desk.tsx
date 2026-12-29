'use client'

import { useId, type ReactNode } from 'react'

import { changeLook } from '@/lib/change-look'
import { isDarkNow } from '@/lib/look'
import { cn } from '@/lib/utils'

export const DeskLamp = ({ className }: { className?: string }) => {
  const lampLightId = useId()

  return (
    <button
      type="button"
      aria-label="Desk lamp: switch between light and dark"
      title="Switch between light and dark"
      onClick={event => changeLook({ mode: isDarkNow() ? 'light' : 'dark' }, event.currentTarget)}
      className={cn('desk-lamp aspect-[110/150] shrink-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring', className)}
    >
      <svg viewBox="0 0 110 150" aria-hidden="true" className="h-full overflow-visible">
        <defs>
          <linearGradient id={lampLightId} x1="0.55" y1="0" x2="0.4" y2="1">
            <stop offset="0" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.42]" />
            <stop offset="1" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.05]" />
          </linearGradient>
        </defs>
        <path d="M12 47L50 61L38 150H-100Z" fill={`url(#${lampLightId})`} className="lamp-light" />
      <g className="lamp-arm fill-none stroke-foreground" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M85 145L99 84L46 38" />
        <path d="M66 148.5a19 11 0 0 1 38 0Z" className="fill-background" />
        <path d="M10 46.5C13 26 32 16 48 24S62 50 52 62Z" className="fill-foreground" />
        <circle cx="99" cy="84" r="4.5" className="fill-background" />
      </g>
      <path d="M22 51.5a8.5 8.5 0 0 0 16 6Z" className="fill-muted-foreground dark:fill-ds-amber-700" />
    </svg>
  </button>
  )
}

const Cross = ({ className }: { className: string }) => <span aria-hidden className={cn('desk-cross max-wide:hidden', className)} />

export const Desk = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className="desk @container/desk relative -mx-4 -mt-6 border-b border-foreground/25 px-4 sm:-mx-6 sm:-mt-8 sm:px-6">
    <div className={className}>{children}</div>
    <Cross className="-bottom-1.5 -left-1.5" />
    <Cross className="-right-1.5 -bottom-1.5" />
  </div>
)
