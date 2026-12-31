'use client'

import { PinIcon } from 'lucide-react'
import Link from 'next/link'
import { ViewTransition, type ReactNode } from 'react'

import { KindBadge, ToneDot } from '@/components/kind-badge'
import { PaperPal } from '@/components/paper-pal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { documentAddress, type Selection } from '@/lib/addresses'
import { fetchDocumentAhead, type DocumentSummary, type IndexData, type UnsortedFile } from '@/lib/api'
import { describeSavedAt } from '@/lib/dates'
import { InlineTitle } from '@/lib/inline-title'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { plainTitleOf } from '@/lib/plain-title'
import { isProjectFolder, projectNameOf } from '@/lib/project-name'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const PALS_ON_DESK = 9
const UNSORTED_LIMIT = 10

export type FilterLink = { href: string; label: ReactNode; tone?: string; count: number; isCurrent: boolean }

export type FilterGroupProps = { heading: string; links: FilterLink[]; onPick: () => void }

export const FilterGroup = ({ heading, links, onPick }: FilterGroupProps) => (
  <section className="grid grid-cols-1 gap-1.5">
    <h2 className="px-2.5 font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
      {heading}
    </h2>
    <ul className="grid grid-cols-1 gap-0.5">
      {links.map(({ href, label, tone, count, isCurrent }) => (
        <li key={href}>
          <Link
            href={href}
            scroll={false}
            onClick={onPick}
            aria-current={isCurrent ? 'true' : undefined}
            className={cn(
              'flex min-h-8 items-baseline justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:py-2.5',
              isCurrent && 'bg-card font-medium text-foreground shadow-(--surface-shadow) ring-1 ring-border',
            )}
          >
            <span className="flex min-w-0 items-baseline gap-2.5">
              {tone === undefined ? null : <ToneDot tone={tone} className="-translate-y-0.5" />}
              <span className="min-w-0">{label}</span>
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{count}</span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
)

type DocumentRowProps = {
  document: DocumentSummary
  index: IndexData
  isTicked: boolean
  snippet?: string
  canPin?: boolean
  onTick: (isTicked: boolean) => void
  onPin?: (address: string) => void
}

export const DocumentRow = ({ document, index, isTicked, snippet, canPin = false, onTick, onPin }: DocumentRowProps) => {
  const kindInfo = index.kinds[document.kind]
  const progress = document.progress
  const address = documentAddress(document)
  const showProgress = progress !== undefined && progress.total > 0

  return (
    <li data-tone={kindInfo?.tone} className={cn('pal-perch flex items-center transition-colors', isTicked && 'bg-muted/70')}>
      <Checkbox
        aria-label={`Select ${plainTitleOf(document.title)}`}
        checked={isTicked}
        onCheckedChange={isChecked => onTick(isChecked === true)}
        className="row-checkbox ml-4 after:-inset-x-4 after:-inset-y-6"
      />
      <Link
        href={address}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        onFocus={() => fetchDocumentAhead(document)}
        className="grid min-w-0 flex-1 grid-cols-1 items-center gap-x-4 gap-y-2 py-3.5 pr-4 pl-3 @[14rem]:grid-cols-[2.5rem_minmax(0,1fr)] @lg:grid-cols-[2.5rem_minmax(0,1fr)_auto]"
      >
        <ViewTransition name={palTransitionName(address)} share="pal-move" default="none">
          <span className="justify-self-center">
            <PaperPal seed={address} tone={kindInfo?.tone} mood={moodOf(document)} className="h-11" />
          </span>
        </ViewTransition>
        <div className="grid min-w-0 grid-cols-1 gap-0.5">
          <span className="font-medium tracking-[-0.01em] text-foreground">
            <InlineTitle text={document.title} />
          </span>
          <span className="text-xs text-muted-foreground">
            <span className={cn(isProjectFolder(document.project) && 'font-mono')}>
              {projectNameOf(document.project)}
            </span>
            {document.branch === undefined ? null : <span className="font-mono"> · {document.branch}</span>}
          </span>
          {snippet === undefined || snippet === '' ? null : (
            <span className="pt-0.5 text-xs leading-relaxed text-muted-foreground">{snippet}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 @[14rem]:col-start-2 @lg:col-start-3">
          {document.isArchived ? <Badge variant="outline">Archived</Badge> : null}
          {document.isMisplaced ? <Badge variant="outline">Wrong folder</Badge> : null}
          {showProgress ? (
            isAllDone(progress) ? (
              <Badge variant="secondary" className="border-transparent bg-ds-green-100 text-ds-green-900">
                All done
              </Badge>
            ) : (
              <Badge variant="secondary" className="font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                {progress.done}/{progress.total}
              </Badge>
            )
          ) : null}
          <KindBadge tone={kindInfo?.tone} label={kindInfo?.label ?? document.kind} />
          <span className="w-10 text-right font-mono text-xs text-muted-foreground tabular-nums">{describeSavedAt(document.id).time}</span>
        </div>
      </Link>
      {canPin && onPin !== undefined ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-pressed={false}
          aria-label={`Pin ${plainTitleOf(document.title)}`}
          title="Pin to top of Up next"
          onClick={() => onPin(address)}
          className="mr-3 shrink-0 text-muted-foreground"
        >
          <PinIcon />
        </Button>
      ) : null}
    </li>
  )
}

export const EmptyState = ({ index, selection }: { index: IndexData; selection: Selection }) => {
  const { kind, project } = selection
  const what = kind === undefined ? 'Nothing is' : `No ${index.kinds[kind].pluralLabel.toLowerCase()} are`
  const where = project === undefined ? '' : ` for ${isProjectFolder(project) ? `\`${projectNameOf(project)}\`` : projectNameOf(project)}`
  const kindsWithCommand = Object.entries(index.kinds).filter(
    ([listedKind, kindInfo]) => (kind === undefined || listedKind === kind) && kindInfo.command !== undefined,
  )

  return (
    <Card>
      <CardContent className="grid grid-cols-1 gap-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
        <PaperPal seed="empty" mood="asleep" className="h-20 sm:row-span-2" />
        <p className="self-end font-heading text-lg font-semibold tracking-(--heading-tracking)">
          <InlineTitle text={`${what} saved${where} yet.`} />
        </p>
        {kindsWithCommand.length === 0 ? null : (
          <div className="grid gap-2 text-sm">
            <p className="text-muted-foreground">In Claude Code, inside the project, run one of these:</p>
            <ul className="grid gap-1.5">
              {kindsWithCommand.map(([listedKind, kindInfo]) => (
                <li key={listedKind} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <code className="rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    {kindInfo.command}
                  </code>
                  <span className="text-muted-foreground">{kindInfo.commandPurpose}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export const UnsortedFiles = ({ files }: { files: UnsortedFile[] }) => (
  <section aria-labelledby="unsorted-heading">
    <Card className="gap-0 py-0">
      <CardHeader className="border-b border-border bg-muted/30 py-3">
        <CardTitle>
          <h2 id="unsorted-heading" className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-foreground">
            Unsorted
          </h2>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          These files do not say what they are. Type{' '}
          <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.75rem] text-foreground">/workdesk:organise</code>{' '}
          in Claude Code to sort them.
        </p>
      </CardHeader>
      <ul className="divide-y divide-border text-sm">
        {files.slice(0, UNSORTED_LIMIT).map(({ name, folder, path }) => (
          <li key={path} className="grid grid-cols-1 gap-0.5 px-4 py-3 wrap-anywhere">
            <span className="font-medium">{name}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {folder === '' ? 'In the Workdesk folder itself' : folder}
            </span>
          </li>
        ))}
        {files.length > UNSORTED_LIMIT ? (
          <li className="px-4 py-3 text-xs text-muted-foreground">and {files.length - UNSORTED_LIMIT} more</li>
        ) : null}
      </ul>
    </Card>
  </section>
)

export const PalsOnDesk = ({ documents, index }: { documents: DocumentSummary[]; index: IndexData }) => (
  <div aria-hidden="true" className="pal-row relative z-1 flex h-16 min-w-0 flex-1 flex-wrap items-end justify-end gap-x-2.5 gap-y-8 @min-[37rem]/desk:gap-x-4">
    {documents.slice(0, PALS_ON_DESK).map((document, position) => (
      <Link
        key={documentAddress(document)}
        href={documentAddress(document)}
        tabIndex={-1}
        aria-label={plainTitleOf(document.title)}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        data-caption={plainTitleOf(document.title)}
        className="pal-caption pal-climb relative block"
        style={{ animationDelay: `${position * 45}ms` }}
      >
        <PaperPal
          seed={documentAddress(document)}
          tone={index.kinds[document.kind]?.tone}
          mood={moodOf(document)}
          isWatching
          className="h-16"
        />
      </Link>
    ))}
  </div>
)
