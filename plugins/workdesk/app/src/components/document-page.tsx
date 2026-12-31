'use client'

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CircleAlertIcon,
  CrosshairIcon,
  InfoIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, ViewTransition } from 'react'

import { CopyButton } from '@/components/copy-button'
import { Desk, DeskLamp } from '@/components/desk'
import { FocusStepCard } from '@/components/document-focus-step'
import { AttributeField, Outline, SheetSection } from '@/components/document-sections'
import {
  BuildLessonsCard,
  ChangeLog,
  LinkedDocumentGroup,
  LinkedDocumentRow,
  MetaEntry,
  VersionLink,
} from '@/components/document-sidebar'
import { KindBadge } from '@/components/kind-badge'
import { NextStepPeek } from '@/components/next-step-peek'
import { PaperConfetti } from '@/components/paper-confetti'
import { PaperPal } from '@/components/paper-pal'
import { RunStatusCard } from '@/components/run-status-card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { documentAddress, resumeCommandFor } from '@/lib/addresses'
import {
  isConflictError,
  reasonOf,
  reloadDocument,
  saveArchived,
  saveTick,
  type DocumentData,
  type LinkDetail,
  type Progress as ProgressCount,
  type RunSummary,
  type Section,
} from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { InlineTitle } from '@/lib/inline-title'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { plainTitleOf } from '@/lib/plain-title'
import { pairShortSections } from '@/lib/sheet-layout'
import { SPEND_ESTIMATE_TOOLTIP, formatDocumentSpend } from '@/lib/spend'
import { nextCodeFenceState, readTaskLines, stepAnchor, type CodeFence } from '@/lib/task-lines'
import { estimateMinutesOf } from '@/lib/time-left'
import { cn } from '@/lib/utils'

const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/
const DEFAULT_FOCUS_MINUTES = 15
const ARCHIVE_TOAST_MS = 5000
const NUMBERED_STEP_PATTERN = /^- \[[ xX]\] 1\. /m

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

const shortenHomeDir = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+\//, '~/')

export const DocumentPage = ({
  initialDocument,
  liveRun,
}: {
  initialDocument: DocumentData
  liveRun?: RunSummary
}) => {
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

  const {
    title,
    fields,
    isArchived = false,
    isMisplaced = false,
    changeLog = [],
    buildLessons = [],
    kindInfo,
    sections,
    earlierVersions = [],
    replacedBy,
    backlinks = [],
    belongsTo,
    spend,
    latestRun,
  } = document
  const activeRun = document.kind === 'plan' ? (liveRun ?? latestRun) : undefined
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
              <h1 className="max-w-3xl font-heading text-[min(2.25rem,11vw)] leading-[1.06] font-semibold tracking-(--title-tracking) text-balance @min-[37rem]/desk:text-5xl @min-[37rem]/desk:leading-[1.05]">
                <InlineTitle text={title} />
              </h1>
            </div>
            <dl className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <MetaEntry term="Saved" value={savedAt.day === undefined ? fields.created : `${savedAt.day} ${savedAt.time}`} />
              <MetaEntry term="Branch" value={fields.branch} isCode />
              <MetaEntry term="Commit" value={fields.commit} isCode />
            </dl>
            {/* Grouped action hierarchy: primary workflow -> grouped copy cluster -> separated archive */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {canFocus || isFocusMode || canResume ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canFocus || isFocusMode ? (
                    <Button
                      type="button"
                      variant={isFocusMode ? 'secondary' : 'default'}
                      size="sm"
                      aria-pressed={isFocusMode}
                      title={isFocusMode ? 'Exit focus (Esc)' : 'Focus mode (f)'}
                      onClick={() => setIsFocusMode(was => !was)}
                    >
                      <CrosshairIcon data-icon="inline-start" />
                      {isFocusMode ? 'Exit focus' : 'Focus'}
                      {isFocusMode ? null : (
                        <kbd
                          aria-hidden="true"
                          className="ml-0.5 rounded-sm bg-primary-foreground/15 px-1 font-mono text-[0.625rem] text-primary-foreground"
                        >
                          f
                        </kbd>
                      )}
                    </Button>
                  ) : null}
                  {canResume ? (
                    <CopyButton
                      text={resumeCommand}
                      label="Copy resume"
                      variant={canFocus || isFocusMode ? 'outline' : 'default'}
                      spokenLabel={`Copy resume command ${resumeCommand}`}
                    />
                  ) : null}
                </div>
              ) : null}
              <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-border bg-card p-0.5 shadow-(--surface-shadow)">
                <CopyButton text={plainTitleOf(title)} label={`Copy ${kindInfo.titleLabel}`} variant="ghost" />
                <CopyButton text={document.copyAll} label="Copy all" spokenLabel="Copy all sections as markdown" variant="ghost" />
                <CopyButton text={reference} label="Copy #ref" spokenLabel={`Copy reference ${reference}`} variant="ghost" />
              </div>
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
        <Alert variant="destructive" role="alert" className="reveal sticky top-18 z-20 my-4 shadow-(--float-shadow)">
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
                  <p className="font-heading text-xl font-semibold tracking-(--heading-tracking)">Tasks remaining</p>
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
                  <p className="font-heading text-xl font-semibold tracking-(--heading-tracking)">All done</p>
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
                <p className="col-span-full border-t border-border pt-4 font-mono text-xs text-muted-foreground">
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
                <Card size="sm" className="luggage-tag gap-0 bg-ds-amber-100/60 py-0">
                  {setAttributes.length === 0 ? (
                    <CardContent className="py-3.5 text-xs text-muted-foreground">
                      Not set: {unsetAttributes.map(({ section }) => section.name).join(', ')}
                    </CardContent>
                  ) : (
                    <>
                      <CardContent className="divide-y divide-border py-3.5">
                        {setAttributes.map(({ section, sectionNumber }) => (
                          <AttributeField key={section.name} section={section} anchor={`section-${sectionNumber + 1}`} />
                        ))}
                      </CardContent>
                      {unsetAttributes.length === 0 ? null : (
                        <CardFooter className="py-2.5 text-xs text-muted-foreground">
                          Not set: {unsetAttributes.map(({ section }) => section.name).join(', ')}
                        </CardFooter>
                      )}
                    </>
                  )}
                </Card>
              )}
              {activeRun === undefined ? null : <RunStatusCard run={activeRun} />}
              {outgoingLinks.length === 0 && backlinks.length === 0 && belongsTo === undefined ? null : (
                <Card size="sm" className="gap-3">
                  <CardHeader>
                    <CardTitle className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      Linked documents
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-3">
                    <LinkedDocumentGroup heading="Part of" documents={belongsTo === undefined ? [] : [belongsTo]} />
                    <LinkedDocumentGroup heading="Belonging to it" documents={backlinks.filter(({ isPart }) => isPart === true)} />
                    {outgoingLinks.length === 0 ? null : (
                      <div className="grid grid-cols-1 gap-1.5">
                        <h3 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                          Links to
                        </h3>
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
                  <CardTitle className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-3 text-sm">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                        File
                      </span>
                      <CopyButton text={document.path} label="Copy path" spokenLabel="Copy file path" variant="ghost" />
                    </div>
                    <p className="font-mono text-xs break-all text-muted-foreground">{shortenHomeDir(document.path)}</p>
                  </div>
                  {spend !== undefined && (spend.totalUsd > 0 || (spend.unpricedTokens ?? 0) > 0) ? (
                    <div className="grid gap-1 border-t border-border pt-3">
                      <span className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                        Spend
                      </span>
                      <p
                        title={SPEND_ESTIMATE_TOOLTIP}
                        className="font-mono text-xs text-muted-foreground tabular-nums"
                      >
                        {formatDocumentSpend(spend)}
                      </p>
                    </div>
                  ) : null}
                  {earlierVersions.length === 0 ? null : (
                    <div className="grid grid-cols-1 gap-1.5 border-t border-border pt-3">
                      <h3 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                        Earlier versions
                      </h3>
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
              {buildLessons.length === 0 ? null : <BuildLessonsCard entries={buildLessons} stepAnchors={stepAnchors} />}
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
          className="reveal fixed right-4 bottom-4 z-30 flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5 text-sm shadow-(--float-shadow)"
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
