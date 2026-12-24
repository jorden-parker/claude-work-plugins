'use client'

import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { PaperPal } from '@/components/paper-pal'

type NextStepPeekProps = { anchor: string; stepNumber: number; seed: string; tone?: string }

export const NextStepPeek = ({ anchor, stepNumber, ...pal }: NextStepPeekProps) => {
  const [outOfSight, setOutOfSight] = useState<'above' | 'below'>()

  useEffect(() => {
    const look = () => {
      const { top, bottom } = document.getElementById(anchor)?.getBoundingClientRect() ?? { top: 0, bottom: 1 }

      setOutOfSight(bottom <= 0 ? 'above' : top >= window.innerHeight ? 'below' : undefined)
    }

    look()
    window.addEventListener('scroll', look, { passive: true })
    window.addEventListener('resize', look)

    return () => {
      window.removeEventListener('scroll', look)
      window.removeEventListener('resize', look)
    }
  }, [anchor])

  if (outOfSight === undefined) {
    return null
  }
  const Arrow = outOfSight === 'above' ? ArrowUpIcon : ArrowDownIcon

  return (
    <a href={`#${anchor}`} aria-label={`Go to step ${stepNumber}, next up`} className="next-step-peek pal-perch">
      <PaperPal {...pal} mood="busy" className="h-14" />
      <span className="mb-2 flex items-center gap-1.5 rounded-md border bg-card px-3 py-2 text-sm font-medium shadow-lg">
        Next: step {stepNumber}
        <Arrow aria-hidden className="size-4" />
      </span>
    </a>
  )
}
