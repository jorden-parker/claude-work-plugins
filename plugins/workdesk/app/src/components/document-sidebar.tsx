'use client'

import Link from 'next/link'
import { useState } from 'react'

import { PaperPal } from '@/components/paper-pal'
import { Button } from '@/components/ui/button'
import { documentAddress } from '@/lib/addresses'
import type { BacklinkSummary, ChangeLogEntry, DocumentData, Progress as ProgressCount, VersionSummary } from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { InlineTitle } from '@/lib/inline-title'
import { linkClass } from '@/lib/markdown'
import { moodOf } from '@/lib/paper-pal'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const NEWEST_CHANGES_SHOWN = 5

export const MetaEntry = ({ term, value, isCode = false }: { term: string; value?: string; isCode?: boolean }) =>
  value === undefined || value === '' || value === 'none' ? null : (
    <div className="flex min-w-0 items-baseline gap-2">
      <dt className="shrink-0 text-muted-foreground">{term}</dt>
      <dd className={cn('min-w-0', isCode && 'font-mono text-xs')}>{value}</dd>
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

export const ChangeLog = ({ entries }: { entries: ChangeLogEntry[] }) => {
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
    className="pal-perch -mx-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent pointer-coarse:py-2.5"
  >
    <span className="flex min-w-[min(100%,9rem)] flex-1 items-center gap-2.5">
      <PaperPal seed={href} tone={tone} mood={moodOf({ progress })} className="h-9" />
      <span className="min-w-0 font-medium"><InlineTitle text={title} /></span>
    </span>
    <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
  </Link>
)

export const LinkedDocumentGroup = ({ heading, documents }: { heading: string; documents: BacklinkSummary[] }) =>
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
