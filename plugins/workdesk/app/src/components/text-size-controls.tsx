import { AArrowDownIcon, AArrowUpIcon, RotateCcwIcon } from 'lucide-react'
import { useLayoutEffect, useState } from 'react'

import { Button } from '@/components/ui/button'

const STORAGE_KEY = 'workdesk-text-size'
const DEFAULT_PERCENT = 100
const SMALLEST_PERCENT = 80
const LARGEST_PERCENT = 200
const STEP_PERCENT = 10

const readSavedPercent = () => {
  const saved = Number(localStorage.getItem(STORAGE_KEY))

  return Number.isFinite(saved) && saved >= SMALLEST_PERCENT && saved <= LARGEST_PERCENT ? saved : DEFAULT_PERCENT
}

export const TextSizeControls = () => {
  const [percent, setPercent] = useState(readSavedPercent)

  useLayoutEffect(() => {
    document.documentElement.style.fontSize = `${percent}%`
  }, [percent])

  const changeTo = (wantedPercent: number) => {
    const nextPercent = Math.min(LARGEST_PERCENT, Math.max(SMALLEST_PERCENT, wantedPercent))
    localStorage.setItem(STORAGE_KEY, String(nextPercent))
    setPercent(nextPercent)
  }

  return (
    <div role="group" aria-label="Text size" className="ml-auto flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Smaller text"
        disabled={percent <= SMALLEST_PERCENT}
        onClick={() => changeTo(percent - STEP_PERCENT)}
      >
        <AArrowDownIcon />
      </Button>
      <span aria-live="polite" className="w-10 text-center text-xs text-muted-foreground tabular-nums">
        {percent}%
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Larger text"
        disabled={percent >= LARGEST_PERCENT}
        onClick={() => changeTo(percent + STEP_PERCENT)}
      >
        <AArrowUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Reset text size to ${DEFAULT_PERCENT}%`}
        disabled={percent === DEFAULT_PERCENT}
        onClick={() => changeTo(DEFAULT_PERCENT)}
      >
        <RotateCcwIcon />
      </Button>
    </div>
  )
}
