'use client'

import Link from 'next/link'
import { useState } from 'react'

import { PaperPal } from '@/components/paper-pal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { documentAddress } from '@/lib/addresses'
import type {
  BacklinkSummary,
  BuildLessonSummary,
  ChangeLogEntry,
  DocumentData,
  Progress as ProgressCount,
  VersionSummary,
} from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { InlineTitle } from '@/lib/inline-title'
import { linkClass } from '@/lib/markdown'
import { moodOf } from '@/lib/paper-pal'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const NEWEST_CHANGES_SHOWN = 5
const INITIAL_BUILD_LESSONS_SHOWN = 3

export const MetaEntry = ({ term, value, isCode = false }: { term: string; value?: string; isCode?: boolean }) =>
  value === undefined || value === '' || value === 'none' ? null : (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <dt className="shrink-0 font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">{term}</dt>
      <dd
        className={cn(
          'min-w-0 text-foreground',
          isCode
            ? 'rounded-sm border border-border bg-card px-1.5 py-px font-mono text-xs'
            : 'font-mono text-xs tabular-nums',
        )}
      >
        {value}
      </dd>
    </div>
  )

export const VersionLink = ({ document, version }: { document: DocumentData; version: VersionSummary }) => {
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

export const BuildLessonsCard = ({
  entries,
  stepAnchors = {},
}: {
  entries: BuildLessonSummary[]
  stepAnchors?: Record<number, string>
}) => {
  const [showAll, setShowAll] = useState(false)

  if (entries.length === 0) {
    return null
  }

  const visibleEntries = showAll ? entries : entries.slice(0, INITIAL_BUILD_LESSONS_SHOWN)

  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle>
          <h2 id="build-lessons" className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
            Build lessons
          </h2>
        </CardTitle>
        <CardAction>
          <Badge variant="secondary" className="font-mono text-[0.6875rem] tabular-nums">
            {entries.length}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3">
        <ol aria-labelledby="build-lessons" className="grid grid-cols-1 divide-y divide-border">
          {visibleEntries.map((entry, position) => {
            const stepNumber = Number(entry.context)
            const anchor =
              entry.context !== 'review' && Number.isInteger(stepNumber) && stepNumber > 0
                ? stepAnchors[stepNumber]
                : undefined
            const contextLabel = entry.context === 'review' ? 'Whole-plan review' : `Step ${entry.context}`

            return (
              <li
                key={`${entry.context}-${entry.recordedAt}-${position}`}
                className="grid grid-cols-1 gap-1.5 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    {anchor === undefined ? (
                      <span className="font-medium text-foreground">{contextLabel}</span>
                    ) : (
                      <a href={`#${anchor}`} className={linkClass}>
                        {contextLabel}
                      </a>
                    )}
                    <span className="font-mono text-xs text-muted-foreground">
                      {entry.from} → {entry.to}
                    </span>
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {entry.recordedAt.slice(0, 10)}
                  </span>
                </div>
                <p className="min-w-0 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                  <span className="font-medium text-foreground">Why:</span> {entry.why}
                </p>
                <p className="min-w-0 text-xs leading-relaxed text-foreground wrap-anywhere">
                  <span className="font-medium">Lesson:</span> {entry.lesson}
                </p>
              </li>
            )
          })}
        </ol>
        {entries.length <= INITIAL_BUILD_LESSONS_SHOWN ? null : (
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setShowAll(was => !was)}>
            {showAll ? 'Show fewer' : `Show all ${entries.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

export const ChangeLog = ({ entries }: { entries: ChangeLogEntry[] }) => {
  const [showAll, setShowAll] = useState(false)
  const newestFirst = entries.toReversed()

  return (
    <div className="receipt-shadow">
      <div className="receipt grid grid-cols-1 gap-3 p-3.5 font-mono text-xs">
        <h2
          id="change-log"
          className="border-b border-border pb-2 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground"
        >
          Change log
        </h2>
        <ol aria-labelledby="change-log" className="grid grid-cols-1 gap-2.5">
          {(showAll ? newestFirst : newestFirst.slice(0, NEWEST_CHANGES_SHOWN)).map(({ at, changes }, position) => (
            <li key={entries.length - position} className="grid grid-cols-1 gap-0.5">
              <span className="text-[0.6875rem] text-muted-foreground tabular-nums">
                {at.slice(0, 10)} {at.slice(11, 16)}
              </span>
              {changes.map((change, changeNumber) => (
                <span key={changeNumber} className="min-w-0 font-sans text-xs text-foreground wrap-anywhere">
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

export const LinkedDocumentRow = ({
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
    className="pal-perch -mx-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted pointer-coarse:py-2.5"
  >
    <span className="flex min-w-[min(100%,9rem)] flex-1 items-center gap-2.5">
      <PaperPal seed={href} tone={tone} mood={moodOf({ progress })} className="h-9" />
      <span className="min-w-0 font-medium text-foreground">
        <InlineTitle text={title} />
      </span>
    </span>
    <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">{label}</span>
  </Link>
)

export const LinkedDocumentGroup = ({ heading, documents }: { heading: string; documents: BacklinkSummary[] }) =>
  documents.length === 0 ? null : (
    <div className="grid grid-cols-1 gap-1.5">
      <h3 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">{heading}</h3>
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
