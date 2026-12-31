'use client'

import { AArrowDownIcon, AArrowUpIcon, RotateCcwIcon } from 'lucide-react'
import { useLayoutEffect, useSyncExternalStore } from 'react'

import { Button } from '@/components/ui/button'
import { DEFAULT_PERCENT, LARGEST_PERCENT, SMALLEST_PERCENT, TEXT_SIZE_STORAGE_KEY } from '@/lib/text-size'

const STEP_PERCENT = 10
const sizeListeners = new Set<() => void>()
let fallbackPercent = DEFAULT_PERCENT

const listenToSize = (listener: () => void) => {
  sizeListeners.add(listener)

  return () => void sizeListeners.delete(listener)
}

const readSavedPercent = () => {
  try {
    const saved = Number(localStorage.getItem(TEXT_SIZE_STORAGE_KEY))

    return Number.isFinite(saved) && saved >= SMALLEST_PERCENT && saved <= LARGEST_PERCENT ? saved : DEFAULT_PERCENT
  } catch {
    return fallbackPercent
  }
}

export const TextSizeControls = () => {
  const percent = useSyncExternalStore(listenToSize, readSavedPercent, () => DEFAULT_PERCENT)

  useLayoutEffect(() => {
    document.documentElement.style.fontSize = `${percent}%`
  }, [percent])

  const changeTo = (wantedPercent: number) => {
    const nextPercent = Math.min(LARGEST_PERCENT, Math.max(SMALLEST_PERCENT, wantedPercent))
    fallbackPercent = nextPercent
    try {
      localStorage.setItem(TEXT_SIZE_STORAGE_KEY, String(nextPercent))
    } catch {
      // Storage may be blocked in sandboxed or private contexts.
    }
    sizeListeners.forEach(listener => listener())
  }

  return (
    <div role="group" aria-label="Text size" className="ml-auto flex items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Smaller text"
        disabled={percent <= SMALLEST_PERCENT}
        onClick={() => changeTo(percent - STEP_PERCENT)}
      >
        <AArrowDownIcon />
      </Button>
      <span
        aria-live="polite"
        className="w-10 text-center font-mono text-xs text-muted-foreground tabular-nums @max-[30rem]/header:sr-only"
      >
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
