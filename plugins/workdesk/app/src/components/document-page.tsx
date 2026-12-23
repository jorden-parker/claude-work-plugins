'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, ChevronUpIcon, CircleAlertIcon, InfoIcon, PartyPopperIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { CopyButton } from '@/components/copy-button'
import { KindBadge, ToneDot } from '@/components/kind-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { documentAddress } from '@/lib/addresses'
import { saveArchived, saveTick, type ChangeLogEntry, type DocumentData, type LinkDetail, type Section, type VersionSummary } from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { Markdown, linkClass } from '@/lib/markdown'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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

const SectionCard = ({ section, anchor, onTick }: SectionCardProps) => {
  const [hideCompleted, setHideCompleted] = useState(false)
  const [isCollapsed, setIsCollapsed] = useState(false)
  const hasPartialProgress =
    section.progress !== undefined && section.progress.done > 0 && section.progress.done < section.progress.total
  const isReference = section.emphasis === 'reference'

  return (
    <section aria-labelledby={anchor}>
      <Card
        className={cn(
          'gap-4',
          section.emphasis === 'lead' && 'border-l-2 border-l-foreground/25',
          section.emphasis === 'attention' && 'ring-ds-amber-700/40 bg-ds-amber-100/25',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-(--card-spacing)">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 id={anchor} className="text-base font-semibold tracking-tight">
              {section.name}
            </h2>
            {section.progress === undefined ? null : <ChecklistProgress {...section.progress} />}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            {hasPartialProgress && section.progress !== undefined ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setHideCompleted(was => !was)}>
                {hideCompleted ? `Show done (${section.progress.done})` : 'Hide done'}
              </Button>
            ) : null}
            {isReference ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsCollapsed(was => !was)}
                aria-expanded={!isCollapsed}
              >
                {isCollapsed ? <ChevronDownIcon data-icon="inline-start" /> : <ChevronUpIcon data-icon="inline-start" />}
                {isCollapsed ? 'Show' : 'Hide'}
              </Button>
            ) : null}
            {section.copyText === undefined ? null : (
              <CopyButton text={section.copyText} spokenLabel={`Copy ${section.name}`} variant="ghost" />
            )}
          </div>
        </div>
        {isReference && isCollapsed ? null : (
          <CardContent>
            <Markdown
              text={section.body}
              links={section.links}
              linkDetails={section.linkDetails}
              images={section.images}
              onTick={onTick}
              highlightNextStep={section.progress !== undefined && section.progress.done < section.progress.total}
              stepDependencies={section.stepDependencies}
              hideCompleted={hideCompleted && hasPartialProgress}
            />
          </CardContent>
        )}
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
      {version.title}
    </Link>
  )
}

const NEWEST_CHANGES_SHOWN = 5

const ChangeLog = ({ entries }: { entries: ChangeLogEntry[] }) => {
  const [showAll, setShowAll] = useState(false)
  const newestFirst = entries.toReversed()

  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle id="change-log" className="text-xs font-medium text-muted-foreground">
          Change log
        </CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        <ol aria-labelledby="change-log" className="grid grid-cols-1 gap-3">
          {(showAll ? newestFirst : newestFirst.slice(0, NEWEST_CHANGES_SHOWN)).map(({ at, changes }, position) => (
            <li key={entries.length - position} className="grid grid-cols-1 gap-0.5">
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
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
      </CardContent>
    </Card>
  )
}

const LinkedDocumentRow = ({ href, tone, title, label }: { href: string; tone?: string; title: string; label: string }) => (
  <Link
    href={href}
    transitionTypes={NAV_FORWARD}
    className="flex items-baseline justify-between gap-3 rounded-md px-2 py-1 text-sm transition-colors hover:bg-accent pointer-coarse:py-2.5"
  >
    <span className="flex min-w-0 items-baseline gap-2">
      <ToneDot tone={tone} className="-translate-y-0.5" />
      <span className="min-w-0 font-medium">{title}</span>
    </span>
    <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
  </Link>
)

const shortenHomeDir = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+\//, '~/')

const reasonOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown))

export const DocumentPage = ({ initialDocument }: { initialDocument: DocumentData }) => {
  const [document, setDocument] = useState(initialDocument)
  const [syncedDocument, setSyncedDocument] = useState(initialDocument)
  const [failure, setFailure] = useState<{ title: string; reason: string }>()
  const { title, fields, isArchived = false, changeLog = [], kindInfo, sections, earlierVersions = [], replacedBy, backlinks = [] } = document
  const savedAt = describeSavedAt(document.id)
  const numbered = sections.map((section, sectionNumber) => ({ section, sectionNumber }))
  const attributes = numbered.filter(({ section }) => section.isAttribute)
  const setAttributes = attributes.filter(({ section }) => !section.isUnset)
  const unsetAttributes = attributes.filter(({ section }) => section.isUnset)
  const body = numbered.filter(({ section }) => !section.isAttribute)
  const setBody = body.filter(({ section }) => !section.isUnset)
  const unsetBody = body.filter(({ section }) => section.isUnset)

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

  if (syncedDocument !== initialDocument) {
    setSyncedDocument(initialDocument)
    setDocument(initialDocument)
  }

  const tick = async (sectionNumber: number, taskNumber: number, isDone: boolean) => {
    const before = document

    setFailure(undefined)
    setDocument({
      ...document,
      sections: sections.map((section, position) =>
        position === sectionNumber ? withTaskMarked(section, taskNumber, isDone) : section,
      ),
    })
    try {
      setDocument(await saveTick(before, sectionNumber, taskNumber, isDone))
    } catch (thrown) {
      setDocument(before)
      setFailure({ title: 'The tick was not saved', reason: reasonOf(thrown) })
    }
  }

  const archive = async () => {
    setFailure(undefined)
    try {
      setDocument(await saveArchived(document, !isArchived))
    } catch (thrown) {
      setFailure({ title: `The ${kindInfo.label.toLowerCase()} was not ${isArchived ? 'restored' : 'archived'}`, reason: reasonOf(thrown) })
    }
  }

  const ArchiveButtonIcon = isArchived ? ArchiveRestoreIcon : ArchiveIcon

  return (
    <article className="grid grid-cols-1 gap-6 sm:gap-8">
      <header className="grid grid-cols-1 gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4 md:flex-nowrap">
          <div className="grid min-w-0 grid-cols-1 gap-2">
            <KindBadge tone={kindInfo.tone} label={kindInfo.label} />
            <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h1>
          </div>
          <div className="flex flex-wrap gap-2 md:shrink-0">
            <CopyButton text={title} label={`Copy ${kindInfo.titleLabel}`} />
            <CopyButton text={document.copyAll} label="Copy all" spokenLabel="Copy all sections as markdown" />
            <Button type="button" variant="outline" size="sm" onClick={archive}>
              <ArchiveButtonIcon data-icon="inline-start" />
              {isArchived ? 'Restore' : 'Archive'}
            </Button>
          </div>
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
        </dl>
        <Separator />
      </header>
      {failure === undefined ? null : (
        <Alert variant="destructive" role="alert" className="reveal">
          <CircleAlertIcon />
          <AlertTitle>{failure.title}</AlertTitle>
          <AlertDescription>{failure.reason}</AlertDescription>
        </Alert>
      )}
      <div
        className={
          attributes.length > 0
            ? 'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_min(20rem,35%)] lg:gap-8'
            : 'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,48rem)_min(18rem,32%)] lg:justify-between lg:gap-8'
        }
      >
        <div className="grid grid-cols-1 content-start gap-4">
          {setBody.map(({ section, sectionNumber }) => (
            <SectionCard
              key={section.name}
              section={section}
              anchor={`section-${sectionNumber + 1}`}
              onTick={(taskNumber, isDone) => tick(sectionNumber, taskNumber, isDone)}
            />
          ))}
          {unsetBody.length === 0 ? null : (
            <p className="px-1 text-xs text-muted-foreground">
              Nothing recorded: {unsetBody.map(({ section }) => section.name).join(' · ')}
            </p>
          )}
        </div>
        <aside
          aria-label={attributes.length > 0 ? kindInfo.attributesLabel : 'Document details'}
          className="contents lg:sticky lg:top-21 lg:-m-1 lg:grid lg:max-h-[calc(100dvh-6rem)] lg:grid-cols-1 lg:content-start lg:gap-4 lg:self-start lg:overflow-y-auto lg:p-1"
        >
          {attributes.length === 0 ? null : (
            <Card>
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
          {setBody.length < 2 ? null : (
            <Card size="sm" className="gap-2 max-lg:order-first">
              <CardHeader>
                <CardTitle className="text-xs font-medium text-muted-foreground">On this page</CardTitle>
              </CardHeader>
              <CardContent>
                <nav aria-label="On this page">
                  <ul className="flex flex-wrap gap-1 text-sm lg:grid lg:grid-cols-1">
                    {setBody.map(({ section, sectionNumber }) => (
                      <li key={section.name}>
                        <a
                          href={`#section-${sectionNumber + 1}`}
                          className="flex items-baseline justify-between gap-2 rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground pointer-coarse:py-2.5"
                        >
                          <span className="flex min-w-0 items-baseline gap-2">
                            {section.emphasis === 'attention' ? (
                              <span aria-hidden className="size-1.5 shrink-0 -translate-y-0.5 rounded-full bg-ds-amber-700" />
                            ) : null}
                            <span className="min-w-0">{section.name}</span>
                          </span>
                          {section.progress === undefined || section.progress.total === 0 ? null : (
                            <span className="shrink-0 text-xs tabular-nums">
                              {section.progress.done}/{section.progress.total}
                            </span>
                          )}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              </CardContent>
            </Card>
          )}
          {outgoingLinks.length === 0 && backlinks.length === 0 ? null : (
            <Card size="sm" className="gap-3">
              <CardHeader>
                <CardTitle className="text-xs font-medium text-muted-foreground">Linked documents</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3">
                {outgoingLinks.length === 0 ? null : (
                  <div className="grid grid-cols-1 gap-1.5">
                    <h3 className="text-xs font-medium text-muted-foreground">Links to</h3>
                    <ul className="grid grid-cols-1 gap-1">
                      {outgoingLinks.map(detail => (
                        <li key={detail.href}>
                          <LinkedDocumentRow href={detail.href} tone={detail.tone} title={detail.title} label={detail.label} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {backlinks.length === 0 ? null : (
                  <div className="grid grid-cols-1 gap-1.5">
                    <h3 className="text-xs font-medium text-muted-foreground">Referenced by</h3>
                    <ul className="grid grid-cols-1 gap-1">
                      {backlinks.map(backlink => {
                        const href = documentAddress(backlink)

                        return (
                          <li key={href}>
                            <LinkedDocumentRow href={href} tone={backlink.tone} title={backlink.title} label={backlink.label} />
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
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
    </article>
  )
}
