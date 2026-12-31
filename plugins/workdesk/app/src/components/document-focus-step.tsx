'use client'

import { CheckIcon, PauseIcon, PlayIcon, RotateCcwIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import type { Section } from '@/lib/api'
import { Markdown } from '@/lib/markdown'
import { extractStepBlock, type Subtask } from '@/lib/task-lines'

const EXTEND_SECONDS = 5 * 60

const formatClock = (seconds: number) => {
  const clamped = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(clamped / 60)
  const remainder = clamped % 60

  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

type FocusStepCardProps = {
  section: Section
  stepNumber: number
  totalSteps: number
  stepLineNumber: number
  nextSubtask?: Subtask
  estimatedMinutes: number
  stepAnchors: Record<string, string>
  onMarkDone: () => void
  onExit: () => void
}

export const FocusStepCard = ({
  section,
  stepNumber,
  totalSteps,
  stepLineNumber,
  nextSubtask,
  estimatedMinutes,
  stepAnchors,
  onMarkDone,
  onExit,
}: FocusStepCardProps) => {
  const totalSeconds = Math.max(60, Math.round(estimatedMinutes * 60))
  const [boxTotalSeconds, setBoxTotalSeconds] = useState(totalSeconds)
  const [remainingSeconds, setRemainingSeconds] = useState(totalSeconds)
  const [isRunning, setIsRunning] = useState(false)
  const targetEndMsRef = useRef<number | null>(null)
  const savedTitleRef = useRef<string | null>(null)
  const { title: stepTitle, details: stepDetails } = extractStepBlock(section.body, stepLineNumber)

  useEffect(() => {
    if (!isRunning) {
      return
    }
    const sync = () => {
      if (targetEndMsRef.current === null) {
        return
      }
      const next = Math.max(0, Math.ceil((targetEndMsRef.current - Date.now()) / 1000))
      setRemainingSeconds(next)
      if (next <= 0) {
        targetEndMsRef.current = null
        setIsRunning(false)
      }
    }

    sync()
    const interval = setInterval(sync, 1000)
    window.document.addEventListener('visibilitychange', sync)

    return () => {
      clearInterval(interval)
      window.document.removeEventListener('visibilitychange', sync)
    }
  }, [isRunning])

  useEffect(() => {
    if (!isRunning) {
      if (savedTitleRef.current !== null) {
        window.document.title = savedTitleRef.current
        savedTitleRef.current = null
      }
      return
    }
    if (savedTitleRef.current === null) {
      savedTitleRef.current = window.document.title
    }
    window.document.title = `⏱ ${formatClock(remainingSeconds)} · Step ${stepNumber} — Workdesk`
  }, [isRunning, remainingSeconds, stepNumber])

  useEffect(
    () => () => {
      if (savedTitleRef.current !== null) {
        window.document.title = savedTitleRef.current
        savedTitleRef.current = null
      }
    },
    [],
  )

  const elapsedPercent = Math.min(100, Math.max(0, ((boxTotalSeconds - remainingSeconds) / boxTotalSeconds) * 100))

  const extendFiveMinutes = () => {
    if (isRunning && targetEndMsRef.current !== null) {
      targetEndMsRef.current += EXTEND_SECONDS * 1000
      const next = Math.max(0, Math.ceil((targetEndMsRef.current - Date.now()) / 1000))
      setRemainingSeconds(next)
      setBoxTotalSeconds(previous => previous + EXTEND_SECONDS)
    } else if (remainingSeconds === 0) {
      targetEndMsRef.current = Date.now() + EXTEND_SECONDS * 1000
      setRemainingSeconds(EXTEND_SECONDS)
      setBoxTotalSeconds(EXTEND_SECONDS)
      setIsRunning(true)
    } else {
      setRemainingSeconds(previous => previous + EXTEND_SECONDS)
      setBoxTotalSeconds(previous => previous + EXTEND_SECONDS)
    }
  }

  return (
    <section aria-label="Focus mode" className="reveal mx-auto my-8 w-full max-w-2xl">
      <Card className="border-input shadow-(--float-shadow)">
        <CardHeader className="border-b border-border bg-muted/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge variant="secondary" className="font-mono text-xs tabular-nums">
                Step {stepNumber} of {totalSteps}
              </Badge>
              <span className="font-mono text-xs uppercase tracking-[0.05em] text-muted-foreground">{section.name}</span>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={onExit}>
              Exit focus (Esc)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5">
          <div className="font-heading text-xl leading-snug font-semibold tracking-(--heading-tracking)">
            <Markdown
              text={stepTitle}
              links={section.links}
              linkDetails={section.linkDetails}
              images={section.images}
              stepAnchors={stepAnchors}
            />
          </div>
          {stepDetails === '' ? null : (
            <div className="rounded-lg border border-border bg-muted/40 p-4">
              <Markdown
                text={stepDetails}
                links={section.links}
                linkDetails={section.linkDetails}
                images={section.images}
                stepAnchors={stepAnchors}
              />
            </div>
          )}
          {nextSubtask === undefined ? null : (
            <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-ds-amber-700/40 bg-ds-amber-100 p-3.5 text-sm">
              <span className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-ds-amber-900">
                Remaining subtask
              </span>
              <Markdown
                text={nextSubtask.text}
                links={section.links}
                linkDetails={section.linkDetails}
                images={section.images}
                stepAnchors={stepAnchors}
              />
            </div>
          )}
          <div className="grid grid-cols-1 gap-3.5 rounded-lg border border-border bg-background p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              {remainingSeconds === 0 ? (
                <span role="status" aria-live="polite" className="text-xs font-medium text-foreground">
                  Time box complete — take a breath or keep going.
                </span>
              ) : (
                <span className="font-mono text-xs uppercase tracking-[0.05em] text-muted-foreground">
                  Time box ({Math.round(estimatedMinutes)} min)
                </span>
              )}
              <span
                aria-label="Time remaining"
                className="font-mono text-3xl leading-none font-semibold tracking-tight text-foreground tabular-nums sm:text-4xl"
              >
                {formatClock(remainingSeconds)}
              </span>
            </div>
            <Progress value={elapsedPercent} aria-label="Time box progress" className="h-1.5" />
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (isRunning) {
                    const left =
                      targetEndMsRef.current === null
                        ? remainingSeconds
                        : Math.max(0, Math.ceil((targetEndMsRef.current - Date.now()) / 1000))
                    targetEndMsRef.current = null
                    setRemainingSeconds(left)
                    setIsRunning(false)
                  } else if (remainingSeconds === 0) {
                    targetEndMsRef.current = Date.now() + totalSeconds * 1000
                    setBoxTotalSeconds(totalSeconds)
                    setRemainingSeconds(totalSeconds)
                    setIsRunning(true)
                  } else {
                    targetEndMsRef.current = Date.now() + remainingSeconds * 1000
                    setIsRunning(true)
                  }
                }}
              >
                {isRunning ? <PauseIcon data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                {isRunning ? 'Pause' : 'Start'}
              </Button>
              {remainingSeconds <= EXTEND_SECONDS ? (
                <Button type="button" variant="outline" size="sm" onClick={extendFiveMinutes}>
                  +5 min
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  targetEndMsRef.current = null
                  setIsRunning(false)
                  setBoxTotalSeconds(totalSeconds)
                  setRemainingSeconds(totalSeconds)
                }}
              >
                <RotateCcwIcon data-icon="inline-start" />
                Reset
              </Button>
            </div>
          </div>
        </CardContent>
        <CardFooter className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" onClick={onMarkDone}>
            <CheckIcon data-icon="inline-start" />
            {nextSubtask === undefined ? 'Mark done' : 'Mark subtask done'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onExit}>
            Exit focus (Esc)
          </Button>
        </CardFooter>
      </Card>
    </section>
  )
}
