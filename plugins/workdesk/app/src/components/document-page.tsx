'use client'

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  CrosshairIcon,
  InfoIcon,
  PartyPopperIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, ViewTransition } from 'react'

import { CopyButton } from '@/components/copy-button'
import { Desk, DeskLamp } from '@/components/desk'
import { KindBadge } from '@/components/kind-badge'
import { NextStepPeek } from '@/components/next-step-peek'
import { PaperConfetti } from '@/components/paper-confetti'
import { PaperPal } from '@/components/paper-pal'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { documentAddress, resumeCommandFor } from '@/lib/addresses'
import {
  isConflictError,
  reasonOf,
  reloadDocument,
  saveArchived,
  saveTick,
  type BacklinkSummary,
  type ChangeLogEntry,
  type DocumentData,
  type LinkDetail,
  type Progress as ProgressCount,
  type Section,
  type VersionSummary,
} from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { InlineTitle, plainTitleOf } from '@/lib/inline-title'
import { Markdown, linkClass } from '@/lib/markdown'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { pairShortSections } from '@/lib/sheet-layout'
import { SPEND_ESTIMATE_TOOLTIP, formatDocumentSpend } from '@/lib/spend'
import { extractStepBlock, nextCodeFenceState, readTaskLines, stepAnchor, type CodeFence, type Subtask } from '@/lib/task-lines'
import { describeTimeLeft, estimateMinutesOf } from '@/lib/time-left'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/
const DEFAULT_FOCUS_MINUTES = 15
const EXTEND_SECONDS = 5 * 60
const ARCHIVE_TOAST_MS = 5000

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)

const withTaskMarked = (section: Section, taskNumber: number, isDone: boolean): Section => {
  let fence: CodeFence | undefined
  let taskCount = 0
  const lines = section.body.split('\n').map(line => {
    const nextFence = nextCodeFenceState(line, fence)
    const isFenceBoundary = nextFence !== fence
    fence = nextFence
    if (fence !== undefined || isFenceBoundary || !TASK_LINE_PATTERN.test(line)) {
      return line
    }

    return taskCount++ === taskNumber ? line.replace(TASK_LINE_PATTERN, `$1${isDone ? 'x' : ' '}$3`) : line
  })
  const progress =
    section.progress === undefined
      ? undefined
      : { ...section.progress, done: section.progress.done + (isDone ? 1 : -1) }

  return { ...section, body: lines.join('\n'), progress }
}

const totalProgressOf = (sections: Section[]): ProgressCount =>
  sections.reduce(
    (sum, { progress }) => ({ done: sum.done + (progress?.done ?? 0), total: sum.total + (progress?.total ?? 0) }),
    { done: 0, total: 0 },
  )

type PalLook = { seed: string; tone?: string }

const ChecklistProgress = ({ done, total, timeLeft }: ProgressCount & { timeLeft?: string }) =>
  total === 0 ? null : (
    <div className="grid grid-cols-1 justify-items-start gap-2">
      <Progress value={(done / total) * 100} className="h-1.5 w-32 max-w-full" aria-label={`${done} of ${total} done`} />
      <span className="text-xs text-muted-foreground tabular-nums">
        {done} of {total} done
      </span>
      {timeLeft === undefined ? null : <span className="text-xs text-muted-foreground tabular-nums">{timeLeft}</span>}
      {done === total ? (
        <Badge className="pop-in bg-ds-green-100 text-ds-green-900">
          <PartyPopperIcon data-icon="inline-start" />
          All done
        </Badge>
      ) : null}
    </div>
  )

type SheetSectionProps = {
  section: Section
  anchor: string
  stepAnchors: Record<string, string>
  isPaired: boolean
  pal: PalLook
  onTick: (taskNumber: number, isDone: boolean) => void
}

const SheetSection = ({ section, anchor, stepAnchors, isPaired, pal, onTick }: SheetSectionProps) => {
  const [hideCompleted, setHideCompleted] = useState(false)
  const [isCollapsed, setIsCollapsed] = useState(section.emphasis === 'reference')
  const { progress } = section
  const hasTrail = progress !== undefined && progress.total > 0
  const hasPartialProgress = hasTrail && progress.done > 0 && progress.done < progress.total
  const isReference = section.emphasis === 'reference'

  return (
    <section
      aria-labelledby={anchor}
      className={cn(
        'sheet-section',
        isPaired && 'is-paired',
        section.emphasis === 'lead' && 'is-lead',
        section.emphasis === 'attention' && 'sticky-note',
        isReference && 'folder',
      )}
    >
      <div className="sheet-margin">
        <h2 id={anchor} className="font-heading text-lg leading-snug font-semibold tracking-tight">
          {section.name}
        </h2>
        {hasTrail ? <ChecklistProgress {...progress} timeLeft={describeTimeLeft(section.body)} /> : null}
        <div className="-ml-2.5 flex flex-wrap items-center gap-x-0.5 text-muted-foreground">
          {section.copyText === undefined ? null : (
            <CopyButton text={section.copyText} spokenLabel={`Copy ${section.name}`} variant="ghost" />
          )}
          {hasPartialProgress ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setHideCompleted(was => !was)}>
              {hideCompleted ? `Show done (${progress.done})` : 'Hide done'}
            </Button>
          ) : null}
          {isReference ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="aria-expanded:bg-transparent"
              onClick={() => setIsCollapsed(was => !was)}
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? <ChevronDownIcon data-icon="inline-start" /> : <ChevronUpIcon data-icon="inline-start" />}
              {isCollapsed ? 'Show' : 'Hide'}
            </Button>
          ) : null}
        </div>
      </div>
      {isReference && isCollapsed ? null : (
        <div className="min-w-0">
          <Markdown
            text={section.body}
            links={section.links}
            linkDetails={section.linkDetails}
            images={section.images}
            onTick={onTick}
            highlightNextStep={hasTrail && progress.done < progress.total}
            stepDependencies={section.stepDependencies}
            hideCompleted={hideCompleted && hasPartialProgress}
            anchor={anchor}
            stepAnchors={stepAnchors}
            walker={hasTrail ? { ...pal, mood: moodOf({ progress }) } : undefined}
          />
        </div>
      )}
    </section>
  )
}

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

const FocusStepCard = ({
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
      <Card>
        <CardHeader className="border-b">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="tabular-nums">
                Step {stepNumber} of {totalSteps}
              </Badge>
              <span className="text-xs text-muted-foreground">{section.name}</span>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={onExit}>
              Exit focus (Esc)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5">
          <div className="text-lg font-medium leading-snug">
            <Markdown
              text={stepTitle}
              links={section.links}
              linkDetails={section.linkDetails}
              images={section.images}
              stepAnchors={stepAnchors}
            />
          </div>
          {stepDetails === '' ? null : (
            <div className="rounded-lg border bg-muted/40 p-4">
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
            <div className="grid grid-cols-1 gap-1 rounded-lg border border-ds-amber-700/40 bg-ds-amber-100 p-3 text-sm">
              <span className="text-xs font-medium text-ds-amber-900">Remaining subtask</span>
              <Markdown
                text={nextSubtask.text}
                links={section.links}
                linkDetails={section.linkDetails}
                images={section.images}
                stepAnchors={stepAnchors}
              />
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 rounded-lg border bg-background p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {remainingSeconds === 0 ? (
                <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
                  Time box complete — take a breath or keep going.
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Time box ({Math.round(estimatedMinutes)} min)
                </span>
              )}
              <span aria-label="Time remaining" className="font-mono text-sm font-medium tabular-nums">
                {formatClock(remainingSeconds)}
              </span>
            </div>
            <Progress value={elapsedPercent} aria-label="Time box progress" className="h-2" />
            <div className="flex flex-wrap items-center gap-2 pt-1">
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

const AttributeField = ({ section, anchor }: { section: Section; anchor: string }) => (
  <section aria-labelledby={anchor} className="grid grid-cols-1 gap-1.5 py-3 first:pt-0 last:pb-0">
    <div className="flex items-center justify-between gap-2">
      <h2 id={anchor} className="text-xs font-medium text-muted-foreground">
        {section.name}
      </h2>
      {section.copyText === undefined ? null : (
        <CopyButton text={section.copyText} spokenLabel={`Copy ${section.name}`} variant="ghost" />
      )}
    </div>
    <div className="text-sm">
      <Markdown text={section.body} links={section.links} linkDetails={section.linkDetails} images={section.images} />
    </div>
  </section>
)

const MetaEntry = ({ term, value, isCode = false }: { term: string; value?: string; isCode?: boolean }) =>
  value === undefined || value === '' || value === 'none' ? null : (
    <div className="flex min-w-0 items-baseline gap-2">
      <dt className="shrink-0 text-muted-foreground">{term}</dt>
      <dd className={cn('min-w-0', isCode && 'font-mono text-xs')}>{value}</dd>
    </div>
  )

const VersionLink = ({ document, version }: { document: DocumentData; version: VersionSummary }) => {
  const savedAt = describeSavedAt(version.id)

  return (
    <Link
      href={documentAddress({ kind: document.kind, project: document.project, id: version.id })}
      transitionTypes={NAV_FORWARD}
      className={linkClass}
    >
      {savedAt.day === undefined ? null : (
        <span className="font-mono text-xs tabular-nums">
          {savedAt.day} {savedAt.time}{' '}
        </span>
      )}
      <InlineTitle text={version.title} />
    </Link>
  )
}

const NEWEST_CHANGES_SHOWN = 5
const READING_LINE = 0.35
const NUMBERED_STEP_PATTERN = /^- \[[ xX]\] 1\. /m

const ChangeLog = ({ entries }: { entries: ChangeLogEntry[] }) => {
  const [showAll, setShowAll] = useState(false)
  const newestFirst = entries.toReversed()

  return (
    <div className="receipt-shadow">
      <div className="receipt grid grid-cols-1 gap-3 px-4 pt-4 pb-7 font-mono text-xs">
        <h2 id="change-log" className="border-b border-dashed border-foreground/30 pb-2 text-center text-sm font-semibold">
          Change log
        </h2>
        <ol aria-labelledby="change-log" className="grid grid-cols-1 gap-3">
          {(showAll ? newestFirst : newestFirst.slice(0, NEWEST_CHANGES_SHOWN)).map(({ at, changes }, position) => (
            <li key={entries.length - position} className="grid grid-cols-1 gap-0.5">
              <span className="text-muted-foreground tabular-nums">
                {at.slice(0, 10)} {at.slice(11, 16)}
              </span>
              {changes.map((change, changeNumber) => (
                <span key={changeNumber} className="min-w-0 wrap-anywhere">
                  {change}
                </span>
              ))}
            </li>
          ))}
        </ol>
        {entries.length <= NEWEST_CHANGES_SHOWN ? null : (
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setShowAll(was => !was)}>
            {showAll ? 'Show fewer' : `Show all ${entries.length}`}
          </Button>
        )}
      </div>
    </div>
  )
}

const LinkedDocumentRow = ({
  href,
  tone,
  title,
  label,
  progress,
}: {
  href: string
  tone?: string
  title: string
  label: string
  progress?: ProgressCount
}) => (
  <Link
    href={href}
    transitionTypes={NAV_FORWARD}
    className="pal-perch -mx-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent pointer-coarse:py-2.5"
  >
    <span className="flex min-w-[min(100%,9rem)] flex-1 items-center gap-2.5">
      <PaperPal seed={href} tone={tone} mood={moodOf({ progress })} className="h-9" />
      <span className="min-w-0 font-medium"><InlineTitle text={title} /></span>
    </span>
    <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
  </Link>
)

const LinkedDocumentGroup = ({ heading, documents }: { heading: string; documents: BacklinkSummary[] }) =>
  documents.length === 0 ? null : (
    <div className="grid grid-cols-1 gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{heading}</h3>
      <ul className="grid grid-cols-1 gap-1">
        {documents.map(linked => {
          const href = documentAddress(linked)

          return (
            <li key={href}>
              <LinkedDocumentRow href={href} tone={linked.tone} title={linked.title} label={linked.label} />
            </li>
          )
        })}
      </ul>
    </div>
  )

const useSectionInView = (anchors: string[]) => {
  const [current, setCurrent] = useState(anchors[0])
  const watched = anchors.join(' ')

  useEffect(() => {
    const anchorList = watched === '' ? [] : watched.split(' ')
    let frame = 0
    const findCurrent = () => {
      if (anchorList.length === 0) {
        return
      }
      const { scrollHeight } = window.document.documentElement
      const isAtBottom =
        scrollHeight > window.innerHeight &&
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= scrollHeight - 24

      if (isAtBottom) {
        setCurrent(anchorList[anchorList.length - 1])
        return
      }

      const passed = anchorList.filter(anchor => {
        const heading = window.document.getElementById(anchor)

        return heading !== null && heading.closest('section')!.getBoundingClientRect().top < window.innerHeight * READING_LINE
      })
      setCurrent(passed.at(-1) ?? anchorList[0])
    }
    const scheduleFindCurrent = () => {
      if (frame !== 0) {
        return
      }
      frame = requestAnimationFrame(() => {
        frame = 0
        findCurrent()
      })
    }

    findCurrent()
    window.addEventListener('scroll', scheduleFindCurrent, { passive: true })
    window.addEventListener('hashchange', findCurrent)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', scheduleFindCurrent)
      window.removeEventListener('hashchange', findCurrent)
    }
  }, [watched])

  return current
}

const Outline = ({ sections, tone }: { sections: { section: Section; sectionNumber: number }[]; tone?: string }) => {
  const sectionInView = useSectionInView(sections.map(({ sectionNumber }) => `section-${sectionNumber + 1}`))

  return (
    <nav aria-label="On this page" className="@max-[61rem]/page:order-first @max-[61rem]/page:mt-6">
      <ul className="index-tabs">
        {sections.map(({ section, sectionNumber }) => (
          <li key={section.name}>
            <a
              href={`#section-${sectionNumber + 1}`}
              aria-current={sectionInView === `section-${sectionNumber + 1}` ? 'location' : undefined}
              data-kind-of-tab={section.emphasis === 'attention' ? 'note' : section.progress === undefined ? undefined : 'trail'}
              data-tone={tone}
              className="index-tab"
            >
              <span className="min-w-0">{section.name}</span>
              {section.progress === undefined || section.progress.total === 0 ? null : (
                <span className="shrink-0 font-mono text-xs tabular-nums">
                  {section.progress.done}/{section.progress.total}
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

const shortenHomeDir = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+\//, '~/')

export const DocumentPage = ({ initialDocument }: { initialDocument: DocumentData }) => {
  const [document, setDocument] = useState(initialDocument)
  const [failure, setFailure] = useState<{ title: string; reason: string }>()
  const [timesFinished, setTimesFinished] = useState(0)
  const [isFocusMode, setIsFocusMode] = useState(false)
  const [archiveToast, setArchiveToast] = useState<{ wasArchived: boolean }>()
  const pendingTicksRef = useRef(0)
  const confirmedDocumentRef = useRef(initialDocument)
  const tickQueueRef = useRef<Promise<void>>(Promise.resolve())
  const queueEpochRef = useRef(0)
  const archiveToastTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(archiveToastTimerRef.current), [])

  useEffect(() => {
    const isSameIdentity =
      confirmedDocumentRef.current.kind === initialDocument.kind &&
      confirmedDocumentRef.current.project === initialDocument.project &&
      confirmedDocumentRef.current.id === initialDocument.id

    if (!isSameIdentity) {
      queueEpochRef.current += 1
      pendingTicksRef.current = 0
      tickQueueRef.current = Promise.resolve()
      confirmedDocumentRef.current = initialDocument
      clearTimeout(archiveToastTimerRef.current)
      setArchiveToast(undefined)
      setDocument(initialDocument)
      setTimesFinished(0)
      setFailure(undefined)
      setIsFocusMode(false)
    } else if (pendingTicksRef.current === 0) {
      confirmedDocumentRef.current = initialDocument
      setDocument(initialDocument)
    }
  }, [initialDocument])

  const { title, fields, isArchived = false, isMisplaced = false, changeLog = [], kindInfo, sections, earlierVersions = [], replacedBy, backlinks = [], belongsTo, spend } = document
  const savedAt = describeSavedAt(document.id)
  const pal = { seed: documentAddress(document), tone: kindInfo.tone }
  const progress = totalProgressOf(sections)
  const numbered = sections.map((section, sectionNumber) => ({ section, sectionNumber }))
  const attributes = numbered.filter(({ section }) => section.isAttribute)
  const setAttributes = attributes.filter(({ section }) => !section.isUnset)
  const unsetAttributes = attributes.filter(({ section }) => section.isUnset)
  const body = numbered.filter(({ section }) => !section.isAttribute)
  const setBody = body.filter(({ section }) => !section.isUnset)
  const unsetBody = body.filter(({ section }) => section.isUnset)

  const isPaired = pairShortSections(setBody.map(({ section }) => section))
  const numberedChecklist = setBody.find(({ section }) => NUMBERED_STEP_PATTERN.test(section.body))
  const stepAnchors = Object.fromEntries(
    numberedChecklist === undefined
      ? []
      : readTaskLines(numberedChecklist.section.body).steps.map((_step, position) => [
          position + 1,
          stepAnchor(`section-${numberedChecklist.sectionNumber + 1}`, position + 1),
        ]),
  )
  const firstUnfinished = setBody.find(({ section: { progress } }) => progress !== undefined && progress.done < progress.total)
  const unfinishedTasks =
    firstUnfinished === undefined
      ? undefined
      : readTaskLines(firstUnfinished.section.body, firstUnfinished.section.stepDependencies)
  const nextStep = unfinishedTasks?.nextStep
  const nextStepNumber = unfinishedTasks?.nextStepNumber
  const nextSubtask = unfinishedTasks?.nextSubtask
  const hasRemainingTasks = progress.total > 0 && progress.done < progress.total
  const canFocus = !isArchived && firstUnfinished !== undefined && nextStep !== undefined
  const canResume = !isArchived && firstUnfinished !== undefined

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isFocusMode) {
        event.preventDefault()
        setIsFocusMode(false)
        return
      }
      if (
        event.key === 'f' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableTarget(event.target) &&
        (canFocus || isFocusMode)
      ) {
        event.preventDefault()
        setIsFocusMode(was => !was)
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canFocus, isFocusMode])

  const outgoingByHref = new Map<string, LinkDetail>()
  for (const section of sections) {
    if (section.linkDetails !== undefined) {
      for (const detail of Object.values(section.linkDetails)) {
        if (!outgoingByHref.has(detail.href)) {
          outgoingByHref.set(detail.href, detail)
        }
      }
    }
  }
  const outgoingLinks = [...outgoingByHref.values()]

  const tick = (sectionNumber: number, taskNumber: number, isDone: boolean) => {
    const epoch = queueEpochRef.current

    pendingTicksRef.current += 1
    setFailure(undefined)
    setDocument(current => ({
      ...current,
      sections: current.sections.map((section, position) =>
        position === sectionNumber ? withTaskMarked(section, taskNumber, isDone) : section,
      ),
    }))

    const run = async () => {
      if (queueEpochRef.current !== epoch) {
        return
      }
      const before = confirmedDocumentRef.current
      try {
        const saved = await saveTick(before, sectionNumber, taskNumber, isDone)
        if (queueEpochRef.current !== epoch) {
          return
        }
        const wasAllDone = isAllDone(totalProgressOf(confirmedDocumentRef.current.sections))
        confirmedDocumentRef.current = saved
        pendingTicksRef.current = Math.max(0, pendingTicksRef.current - 1)
        if (pendingTicksRef.current === 0) {
          setDocument(saved)
          if (!wasAllDone && isAllDone(totalProgressOf(saved.sections))) {
            setTimesFinished(was => was + 1)
          }
        }
      } catch (thrown) {
        if (queueEpochRef.current !== epoch) {
          return
        }
        if (isConflictError(thrown)) {
          queueEpochRef.current += 1
          pendingTicksRef.current = 0
          tickQueueRef.current = Promise.resolve()
          setDocument(confirmedDocumentRef.current)
          setFailure({ title: 'Document changed since you opened it', reason: reasonOf(thrown) })
          void reloadDocument(before)
          return
        }
        pendingTicksRef.current = Math.max(0, pendingTicksRef.current - 1)
        setDocument(current => ({
          ...current,
          sections: current.sections.map((section, position) =>
            position === sectionNumber ? withTaskMarked(section, taskNumber, !isDone) : section,
          ),
        }))
        setFailure({ title: 'The tick was not saved', reason: reasonOf(thrown) })
      }
    }

    const next = tickQueueRef.current.then(run, run)
    tickQueueRef.current = next
    return next
  }

  const archive = async () => {
    setFailure(undefined)
    const targetArchived = !isArchived
    try {
      const saved = await saveArchived(document, targetArchived)
      confirmedDocumentRef.current = saved
      setDocument(saved)
      setArchiveToast({ wasArchived: isArchived })
      clearTimeout(archiveToastTimerRef.current)
      archiveToastTimerRef.current = setTimeout(() => setArchiveToast(undefined), ARCHIVE_TOAST_MS)
    } catch (thrown) {
      setFailure({ title: `The ${kindInfo.label.toLowerCase()} was not ${isArchived ? 'restored' : 'archived'}`, reason: reasonOf(thrown) })
    }
  }

  const undoArchive = async (targetArchived: boolean) => {
    setFailure(undefined)
    clearTimeout(archiveToastTimerRef.current)
    setArchiveToast(undefined)
    try {
      const saved = await saveArchived(document, targetArchived)
      confirmedDocumentRef.current = saved
      setDocument(saved)
    } catch (thrown) {
      setFailure({
        title: `The ${kindInfo.label.toLowerCase()} was not ${targetArchived ? 'archived' : 'restored'}`,
        reason: reasonOf(thrown),
      })
    }
  }

  const ArchiveButtonIcon = isArchived ? ArchiveRestoreIcon : ArchiveIcon
  const reference = `#${document.kind}:${document.id}`
  const resumeCommand = resumeCommandFor(document)

  return (
    <article className="grid grid-cols-1">
      {timesFinished === 0 ? null : <PaperConfetti key={timesFinished} />}
      <header>
        <Desk className="flex flex-wrap items-end justify-end gap-x-8 gap-y-2 pt-8 @min-[37rem]/desk:pt-12 @min-[45rem]/desk:flex-nowrap @min-[45rem]/desk:justify-between">
          <div className="grid min-w-0 basis-full grid-cols-1 gap-4 @min-[45rem]/desk:basis-auto @min-[45rem]/desk:pb-8">
            <div className="grid grid-cols-1 justify-items-start gap-3">
              <KindBadge tone={kindInfo.tone} label={kindInfo.label} />
              <h1 className="max-w-3xl text-[min(2.25rem,11vw)] leading-[1.08] font-heading font-semibold tracking-(--title-tracking) text-balance @min-[37rem]/desk:text-5xl @min-[37rem]/desk:leading-[1.08]">
                <InlineTitle text={title} />
              </h1>
            </div>
            <dl className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <MetaEntry term="Saved" value={savedAt.day === undefined ? fields.created : `${savedAt.day} ${savedAt.time}`} />
              <MetaEntry term="Branch" value={fields.branch} isCode />
              <MetaEntry term="Commit" value={fields.commit} isCode />
            </dl>
            <div className="flex flex-wrap gap-2">
              <CopyButton text={plainTitleOf(title)} label={`Copy ${kindInfo.titleLabel}`} />
              <CopyButton text={document.copyAll} label="Copy all" spokenLabel="Copy all sections as markdown" />
              <CopyButton text={reference} label="Copy #ref" spokenLabel={`Copy reference ${reference}`} />
              {canResume ? (
                <CopyButton text={resumeCommand} label="Copy resume" spokenLabel={`Copy resume command ${resumeCommand}`} />
              ) : null}
              {canFocus || isFocusMode ? (
                <Button
                  type="button"
                  variant={isFocusMode ? 'secondary' : 'outline'}
                  size="sm"
                  aria-pressed={isFocusMode}
                  title={isFocusMode ? 'Exit focus (Esc)' : 'Focus mode (f)'}
                  onClick={() => setIsFocusMode(was => !was)}
                >
                  <CrosshairIcon data-icon="inline-start" />
                  {isFocusMode ? 'Exit focus' : 'Focus'}
                  {isFocusMode ? null : (
                    <kbd aria-hidden="true" className="ml-1 rounded border bg-muted px-1 font-mono text-[0.6875rem] text-muted-foreground">
                      f
                    </kbd>
                  )}
                </Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={archive}>
                <ArchiveButtonIcon data-icon="inline-start" />
                {isArchived ? 'Restore' : 'Archive'}
              </Button>
            </div>
            {kindInfo.notice === undefined ? null : (
              <Alert>
                <InfoIcon />
                <AlertDescription>{kindInfo.notice}</AlertDescription>
              </Alert>
            )}
            {isArchived ? (
              <Alert role="status">
                <ArchiveIcon />
                <AlertDescription>
                  This {kindInfo.label.toLowerCase()} is archived. It is left out of the lists, and its file is kept.
                </AlertDescription>
              </Alert>
            ) : null}
            {isMisplaced ? (
              <Alert>
                <InfoIcon />
                <AlertDescription>
                  <p>
                    This file is in the wrong folder of Workdesk. Type <code>/workdesk:organise</code> in Claude Code to move it
                    to where it belongs.
                  </p>
                </AlertDescription>
              </Alert>
            ) : null}
            {replacedBy === undefined ? null : (
              <Alert>
                <InfoIcon />
                <AlertDescription>
                  <p>
                    A newer {kindInfo.label.toLowerCase()} replaces this one:{' '}
                    <VersionLink document={document} version={replacedBy} />
                  </p>
                </AlertDescription>
              </Alert>
            )}
          </div>
          <div className="flex shrink-0 items-end">
            <ViewTransition name={palTransitionName(pal.seed)} share="pal-move" default="none">
              <span className="pal-perch relative z-1 block">
                <PaperPal
                  key={timesFinished}
                  {...pal}
                  mood={moodOf({ progress, isArchived })}
                  isWatching
                  className={cn('h-20 @min-[45rem]/desk:h-32', isAllDone(progress) && timesFinished > 0 && 'pal-hop')}
                />
              </span>
            </ViewTransition>
            <DeskLamp className="ml-1 h-28 @min-[45rem]/desk:h-44" />
          </div>
        </Desk>
      </header>
      {failure === undefined ? null : (
        <Alert variant="destructive" role="alert" className="reveal sticky top-18 z-20 my-4 shadow-lg">
          <CircleAlertIcon />
          <AlertTitle>{failure.title}</AlertTitle>
          <AlertDescription>{failure.reason}</AlertDescription>
        </Alert>
      )}
      {isFocusMode ? (
        firstUnfinished !== undefined && nextStep !== undefined && nextStepNumber !== undefined && unfinishedTasks !== undefined ? (
          <FocusStepCard
            key={`${firstUnfinished.sectionNumber}-${nextStep.taskNumber}`}
            section={firstUnfinished.section}
            stepNumber={nextStepNumber}
            totalSteps={unfinishedTasks.steps.length}
            stepLineNumber={nextStep.lineNumber}
            nextSubtask={nextSubtask}
            estimatedMinutes={estimateMinutesOf(nextStep.text) ?? DEFAULT_FOCUS_MINUTES}
            stepAnchors={stepAnchors}
            onMarkDone={() =>
              tick(firstUnfinished.sectionNumber, nextSubtask === undefined ? nextStep.taskNumber : nextSubtask.taskNumber, true)
            }
            onExit={() => setIsFocusMode(false)}
          />
        ) : hasRemainingTasks ? (
          <section aria-label="Focus mode" className="reveal mx-auto my-8 w-full max-w-2xl">
            <Card>
              <CardContent className="grid justify-items-center gap-4 py-6 text-center">
                <div className="grid gap-1">
                  <p className="font-heading text-xl font-semibold">Tasks remaining</p>
                  <p className="text-sm text-muted-foreground">
                    Some unticked items remain in this {kindInfo.label.toLowerCase()}. Exit focus to review the checklist.
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setIsFocusMode(false)}>
                  Exit focus (Esc)
                </Button>
              </CardContent>
            </Card>
          </section>
        ) : (
          <section aria-label="Focus mode" className="reveal mx-auto my-8 w-full max-w-2xl">
            <Card>
              <CardContent className="grid justify-items-center gap-4 py-6 text-center">
                <PaperPal {...pal} mood="proud" className="h-20" />
                <div className="grid gap-1">
                  <p className="font-heading text-xl font-semibold">All done</p>
                  <p className="text-sm text-muted-foreground">Every step in this {kindInfo.label.toLowerCase()} is ticked.</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setIsFocusMode(false)}>
                  Exit focus (Esc)
                </Button>
              </CardContent>
            </Card>
          </section>
        )
      ) : (
        <div className="@container/page">
          <div className="grid grid-cols-1 gap-x-0 gap-y-6 @min-[61rem]/page:grid-cols-[minmax(0,1fr)_min(20rem,30%)]">
            <div className="sheet grid grid-cols-2 content-start">
              {setBody.map(({ section, sectionNumber }, position) => (
                <SheetSection
                  key={section.name}
                  section={section}
                  anchor={`section-${sectionNumber + 1}`}
                  stepAnchors={stepAnchors}
                  isPaired={isPaired[position]}
                  pal={pal}
                  onTick={(taskNumber, isDone) => tick(sectionNumber, taskNumber, isDone)}
                />
              ))}
              {unsetBody.length === 0 ? null : (
                <p className="col-span-full text-xs text-muted-foreground">
                  Nothing recorded: {unsetBody.map(({ section }) => section.name).join(' · ')}
                </p>
              )}
            </div>
            <aside
              aria-label={attributes.length > 0 ? kindInfo.attributesLabel : 'Document details'}
              className="contents @min-[61rem]/page:sticky @min-[61rem]/page:top-16 @min-[61rem]/page:grid @min-[61rem]/page:max-h-[calc(100dvh-4.5rem)] @min-[61rem]/page:grid-cols-1 @min-[61rem]/page:content-start @min-[61rem]/page:gap-5 @min-[61rem]/page:self-start @min-[61rem]/page:overflow-y-auto @min-[61rem]/page:pt-8 @min-[61rem]/page:pr-1 @min-[61rem]/page:pb-20 @min-[61rem]/page:*:not-first:ml-8"
            >
              {setBody.length < 2 ? (
                <span className="@max-[61rem]/page:hidden" />
              ) : (
                <Outline sections={setBody} tone={kindInfo.tone} />
              )}
              {attributes.length === 0 ? null : (
                <Card className="luggage-tag bg-ds-amber-100 pt-9">
                  {setAttributes.length === 0 ? (
                    <CardContent className="text-xs text-muted-foreground">
                      Not set: {unsetAttributes.map(({ section }) => section.name).join(', ')}
                    </CardContent>
                  ) : (
                    <>
                      <CardContent className="divide-y">
                        {setAttributes.map(({ section, sectionNumber }) => (
                          <AttributeField key={section.name} section={section} anchor={`section-${sectionNumber + 1}`} />
                        ))}
                      </CardContent>
                      {unsetAttributes.length === 0 ? null : (
                        <CardFooter className="py-3 text-xs text-muted-foreground">
                          Not set: {unsetAttributes.map(({ section }) => section.name).join(', ')}
                        </CardFooter>
                      )}
                    </>
                  )}
                </Card>
              )}
              {outgoingLinks.length === 0 && backlinks.length === 0 && belongsTo === undefined ? null : (
                <Card size="sm" className="gap-3">
                  <CardHeader>
                    <CardTitle className="text-xs font-medium text-muted-foreground">Linked documents</CardTitle>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-3">
                    <LinkedDocumentGroup heading="Part of" documents={belongsTo === undefined ? [] : [belongsTo]} />
                    <LinkedDocumentGroup heading="Belonging to it" documents={backlinks.filter(({ isPart }) => isPart === true)} />
                    {outgoingLinks.length === 0 ? null : (
                      <div className="grid grid-cols-1 gap-1.5">
                        <h3 className="text-xs font-medium text-muted-foreground">Links to</h3>
                        <ul className="grid grid-cols-1 gap-1">
                          {outgoingLinks.map(detail => (
                            <li key={detail.href}>
                              <LinkedDocumentRow
                                href={detail.href}
                                tone={detail.tone}
                                title={detail.title}
                                label={detail.label}
                                progress={detail.progress}
                              />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <LinkedDocumentGroup heading="Referenced by" documents={backlinks.filter(({ isPart }) => isPart !== true)} />
                  </CardContent>
                </Card>
              )}
              <Card size="sm" className="gap-3">
                <CardHeader>
                  <CardTitle className="text-xs font-medium text-muted-foreground">Details</CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-3 text-sm">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">File</span>
                      <CopyButton text={document.path} label="Copy path" spokenLabel="Copy file path" variant="ghost" />
                    </div>
                    <p className="font-mono text-xs break-all text-muted-foreground">{shortenHomeDir(document.path)}</p>
                  </div>
                  {spend !== undefined && (spend.totalUsd > 0 || (spend.unpricedTokens ?? 0) > 0) ? (
                    <div className="grid gap-1 border-t pt-3">
                      <span className="text-xs font-medium text-muted-foreground">Spend</span>
                      <p
                        title={SPEND_ESTIMATE_TOOLTIP}
                        className="font-mono text-xs text-muted-foreground tabular-nums"
                      >
                        {formatDocumentSpend(spend)}
                      </p>
                    </div>
                  ) : null}
                  {earlierVersions.length === 0 ? null : (
                    <div className="grid grid-cols-1 gap-1.5 border-t pt-3">
                      <h3 className="text-xs font-medium text-muted-foreground">Earlier versions</h3>
                      <ul className="grid grid-cols-1 gap-1">
                        {earlierVersions.map(version => (
                          <li key={version.id}>
                            <VersionLink document={document} version={version} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
              {changeLog.length === 0 ? null : <ChangeLog entries={changeLog} />}
            </aside>
          </div>
        </div>
      )}
      {isFocusMode || firstUnfinished === undefined || nextStepNumber === undefined || isArchived ? null : (
        <NextStepPeek
          anchor={stepAnchor(`section-${firstUnfinished.sectionNumber + 1}`, nextStepNumber)}
          stepNumber={nextStepNumber}
          {...pal}
        />
      )}
      {archiveToast === undefined ? null : (
        <div
          role="status"
          aria-live="polite"
          className="reveal fixed right-4 bottom-4 z-30 flex items-center gap-3 rounded-lg border bg-card px-4 py-2.5 text-sm shadow-lg"
        >
          <span>{archiveToast.wasArchived ? 'Restored' : 'Archived'}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void undoArchive(archiveToast.wasArchived)}>
            Undo
          </Button>
        </div>
      )}
    </article>
  )
}
