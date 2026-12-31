'use client'

import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { PaperPal } from '@/components/paper-pal'

type NextStepPeekProps = { anchor: string; stepNumber: number; seed: string; tone?: string }

export const NextStepPeek = ({ anchor, stepNumber, ...pal }: NextStepPeekProps) => {
  const [outOfSight, setOutOfSight] = useState<'above' | 'below'>()

  useEffect(() => {
    let frame = 0
    const look = () => {
      const { top, bottom } = document.getElementById(anchor)?.getBoundingClientRect() ?? { top: 0, bottom: 1 }

      setOutOfSight(bottom <= 0 ? 'above' : top >= window.innerHeight ? 'below' : undefined)
    }
    const scheduleLook = () => {
      if (frame !== 0) {
        return
      }
      frame = requestAnimationFrame(() => {
        frame = 0
        look()
      })
    }

    look()
    window.addEventListener('scroll', scheduleLook, { passive: true })
    window.addEventListener('resize', scheduleLook)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', scheduleLook)
      window.removeEventListener('resize', scheduleLook)
    }
  }, [anchor])

  if (outOfSight === undefined) {
    return null
  }
  const Arrow = outOfSight === 'above' ? ArrowUpIcon : ArrowDownIcon

  return (
    <a href={`#${anchor}`} aria-label={`Go to step ${stepNumber}, next up`} className="next-step-peek pal-perch">
      <PaperPal {...pal} mood="busy" className="h-14" />
      <span className="mb-2 flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-(--float-shadow) transition-colors hover:border-input hover:bg-muted">
        Next: step <span className="font-mono tabular-nums">{stepNumber}</span>
        <Arrow aria-hidden className="size-3.5 text-muted-foreground" />
      </span>
    </a>
  )
}
