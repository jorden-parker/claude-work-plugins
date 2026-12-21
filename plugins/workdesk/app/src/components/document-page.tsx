'use client'

import { CircleAlertIcon, InfoIcon, PartyPopperIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { CopyButton } from '@/components/copy-button'
import { KindBadge } from '@/components/kind-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { documentAddress } from '@/lib/addresses'
import { saveTick, type DocumentData, type Section, type VersionSummary } from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { Markdown, linkClass } from '@/lib/markdown'
import { NAV_FORWARD } from '@/lib/transitions'

const CODE_FENCE_PATTERN = /^(```|~~~)/
const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/

const withTaskMarked = (section: Section, taskNumber: number, isDone: boolean): Section => {
  let isInCodeFence = false
  let taskCount = 0
  const lines = section.body.split('\n').map(line => {
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    }
    if (isInCodeFence || !TASK_LINE_PATTERN.test(line)) {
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

const ChecklistProgress = ({ done, total }: { done: number; total: number }) =>
  total === 0 ? null : (
    <div className="flex items-center gap-3">
      <Progress value={(done / total) * 100} className="w-24" aria-label={`${done} of ${total} done`} />
      <span className="text-xs text-muted-foreground tabular-nums">
        {done} of {total} done
      </span>
      {done === total ? (
        <Badge className="pop-in bg-ds-green-100 text-ds-green-900">
          <PartyPopperIcon data-icon="inline-start" />
          All done
        </Badge>
      ) : null}
    </div>
  )

type SectionCardProps = {
  section: Section
  anchor: string
  onTick: (taskNumber: number, isDone: boolean) => void
}

const SectionCard = ({ section, anchor, onTick }: SectionCardProps) => (
  <section aria-labelledby={anchor}>
    <Card className="gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-(--card-spacing)">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 id={anchor} className="text-base font-semibold tracking-tight">
            {section.name}
          </h2>
          {section.progress === undefined ? null : <ChecklistProgress {...section.progress} />}
        </div>
        {section.copyText === undefined ? null : (
          <CopyButton text={section.copyText} spokenLabel={`Copy ${section.name}`} />
        )}
      </div>
      <CardContent className={section.isUnset ? 'text-muted-foreground' : undefined}>
        {section.isUnset ? <p>None.</p> : <Markdown text={section.body} links={section.links} onTick={onTick} />}
      </CardContent>
    </Card>
  </section>
)

const AttributeField = ({ section, anchor }: { section: Section; anchor: string }) => (
  <section aria-labelledby={anchor} className="grid gap-1.5 py-3 first:pt-0 last:pb-0">
    <div className="flex items-center justify-between gap-2">
      <h2 id={anchor} className="text-xs font-medium text-muted-foreground">
        {section.name}
      </h2>
      {section.copyText === undefined ? null : (
        <CopyButton text={section.copyText} spokenLabel={`Copy ${section.name}`} />
      )}
    </div>
    <div className={section.isUnset ? 'text-sm text-muted-foreground' : 'text-sm'}>
      {section.isUnset ? 'None.' : <Markdown text={section.body} links={section.links} />}
    </div>
  </section>
)

const MetaEntry = ({ term, value, isCode = false }: { term: string; value?: string; isCode?: boolean }) =>
  value === undefined || value === '' || value === 'none' ? null : (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className={isCode ? 'font-mono text-xs' : undefined}>{value}</dd>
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
      {version.title}
    </Link>
  )
}

const shortenHomeDir = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+\//, '~/')

export const DocumentPage = ({ initialDocument }: { initialDocument: DocumentData }) => {
  const [document, setDocument] = useState(initialDocument)
  const [syncedDocument, setSyncedDocument] = useState(initialDocument)
  const [tickFailure, setTickFailure] = useState<string>()
  const { title, fields, kindInfo, sections, earlierVersions = [], replacedBy } = document
  const savedAt = describeSavedAt(document.id)
  const numbered = sections.map((section, sectionNumber) => ({ section, sectionNumber }))
  const attributes = numbered.filter(({ section }) => section.isAttribute)
  const body = numbered.filter(({ section }) => !section.isAttribute)

  if (syncedDocument !== initialDocument) {
    setSyncedDocument(initialDocument)
    setDocument(initialDocument)
  }

  const tick = async (sectionNumber: number, taskNumber: number, isDone: boolean) => {
    const before = document

    setTickFailure(undefined)
    setDocument({
      ...document,
      sections: sections.map((section, position) =>
        position === sectionNumber ? withTaskMarked(section, taskNumber, isDone) : section,
      ),
    })
    try {
      setDocument(await saveTick(before, sectionNumber, taskNumber, isDone))
    } catch (failure) {
      setDocument(before)
      setTickFailure(failure instanceof Error ? failure.message : String(failure))
    }
  }

  return (
      <article className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">
        <header className="grid gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="grid gap-2">
              <KindBadge tone={kindInfo.tone} label={kindInfo.label} />
              <h1 className="text-3xl font-semibold tracking-tight text-balance">{title}</h1>
            </div>
            <div className="flex gap-2">
              <CopyButton text={title} label={`Copy ${kindInfo.titleLabel}`} />
              <CopyButton text={document.copyAll} label="Copy all" spokenLabel="Copy all sections as markdown" />
            </div>
          </div>
          {kindInfo.notice === undefined ? null : (
            <Alert>
              <InfoIcon />
              <AlertDescription>{kindInfo.notice}</AlertDescription>
            </Alert>
          )}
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
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <MetaEntry term="Saved" value={savedAt.day === undefined ? fields.created : `${savedAt.day} ${savedAt.time}`} />
            <MetaEntry term="Branch" value={fields.branch} isCode />
            <MetaEntry term="Commit" value={fields.commit} isCode />
            <div className="flex w-full min-w-0 items-center gap-2">
              <dt className="text-muted-foreground">File</dt>
              <dd className="flex min-w-0 items-center gap-2">
                <span className="font-mono text-xs break-all">{shortenHomeDir(document.path)}</span>
                <CopyButton text={document.path} label="Copy path" spokenLabel="Copy file path" />
              </dd>
            </div>
            {earlierVersions.length === 0 ? null : (
              <div className="flex w-full min-w-0 items-baseline gap-2">
                <dt className="shrink-0 text-muted-foreground">Earlier versions</dt>
                <dd>
                  <ul className="grid gap-1">
                    {earlierVersions.map(version => (
                      <li key={version.id}>
                        <VersionLink document={document} version={version} />
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
          </dl>
          <Separator />
        </header>
        {tickFailure === undefined ? null : (
          <Alert variant="destructive" role="alert" className="reveal">
            <CircleAlertIcon />
            <AlertTitle>The tick was not saved</AlertTitle>
            <AlertDescription>{tickFailure}</AlertDescription>
          </Alert>
        )}
        <div className={attributes.length > 0 ? 'grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]' : 'grid gap-8'}>
          <div className="grid content-start gap-4">
            {body.map(({ section, sectionNumber }) => (
              <SectionCard
                key={section.name}
                section={section}
                anchor={`section-${sectionNumber + 1}`}
                onTick={(taskNumber, isDone) => tick(sectionNumber, taskNumber, isDone)}
              />
            ))}
          </div>
          {attributes.length === 0 ? null : (
            <aside aria-label={kindInfo.attributesLabel} className="lg:sticky lg:top-22 lg:self-start">
              <Card>
                <CardContent className="divide-y">
                  {attributes.map(({ section, sectionNumber }) => (
                    <AttributeField key={section.name} section={section} anchor={`section-${sectionNumber + 1}`} />
                  ))}
                </CardContent>
              </Card>
            </aside>
          )}
        </div>
      </article>
  )
}
