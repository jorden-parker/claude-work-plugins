import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export const DeskLamp = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 110 150" aria-hidden="true" className={cn('aspect-[110/150] shrink-0 overflow-visible', className)}>
    <defs>
      <linearGradient id="lamp-light" x1="0.55" y1="0" x2="0.4" y2="1">
        <stop offset="0" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.42]" />
        <stop offset="1" className="[stop-color:var(--ds-amber-700)] [stop-opacity:0.05]" />
      </linearGradient>
    </defs>
    <path d="M12 47L50 61L38 150H-100Z" fill="url(#lamp-light)" className="lamp-light" />
    <g className="fill-none stroke-foreground" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M85 145L99 84L46 38" />
      <path d="M66 148.5a19 11 0 0 1 38 0Z" className="fill-background" />
      <path d="M10 46.5C13 26 32 16 48 24S62 50 52 62Z" className="fill-foreground" />
      <circle cx="99" cy="84" r="4.5" className="fill-background" />
    </g>
    <path d="M22 51.5a8.5 8.5 0 0 0 16 6Z" className="fill-muted-foreground dark:fill-ds-amber-700" />
  </svg>
)

const Cross = ({ className }: { className: string }) => <span aria-hidden className={cn('desk-cross max-xl:hidden', className)} />

export const Desk = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn('desk relative -mx-4 -mt-6 border-b border-foreground/25 px-4 sm:-mx-6 sm:-mt-8 sm:px-6', className)}>
    {children}
    <Cross className="-bottom-1.5 -left-1.5" />
    <Cross className="-right-1.5 -bottom-1.5" />
  </div>
)
