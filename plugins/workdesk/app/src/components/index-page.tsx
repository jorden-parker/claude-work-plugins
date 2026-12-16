import { FileTextIcon } from 'lucide-react'
import Link from 'next/link'
import { ViewTransition, type ReactNode } from 'react'

import { KindBadge } from '@/components/kind-badge'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { documentAddress, indexAddress, type Selection } from '@/lib/addresses'
import { fetchDocumentAhead, type DocumentSummary, type IndexData } from '@/lib/api'
import { describeDay, describeSavedAt } from '@/lib/dates'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

type FilterLink = { href: string; label: ReactNode; count: number; isCurrent: boolean }

const FilterGroup = ({ heading, links }: { heading: string; links: FilterLink[] }) => (
  <section className="grid gap-1">
    <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{heading}</h2>
    <ul className="grid gap-0.5">
      {links.map(({ href, label, count, isCurrent }) => (
        <li key={href}>
          <Link
            href={href}
            scroll={false}
            aria-current={isCurrent ? 'true' : undefined}
            className={cn(
              'flex h-8 items-center justify-between gap-2 rounded-md px-2 text-sm transition-colors hover:bg-accent active:bg-accent/60',
              isCurrent && 'bg-accent font-medium',
            )}
          >
            <span className="truncate">{label}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
)

const DocumentRow = ({ document, index }: { document: DocumentSummary; index: IndexData }) => {
  const kindInfo = index.kinds[document.kind]

  return (
    <li>
      <Link
        href={documentAddress(document)}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        onFocus={() => fetchDocumentAhead(document)}
        className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition-colors hover:bg-accent active:bg-accent/60 sm:grid-cols-[3rem_minmax(0,1fr)_auto_12rem]"
      >
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{describeSavedAt(document.id).time}</span>
        <span className="truncate font-medium">{document.title}</span>
        <KindBadge tone={kindInfo?.tone} label={kindInfo?.label ?? document.kind} />
        <span className="hidden truncate text-sm text-muted-foreground sm:block">
          {document.project}
          {document.branch === undefined ? null : <span className="font-mono text-xs"> · {document.branch}</span>}
        </span>
      </Link>
    </li>
  )
}

const EmptyState = ({ index, selection }: { index: IndexData; selection: Selection }) => {
  const { kind, project } = selection
  const what = kind === undefined ? 'Nothing is' : `No ${index.kinds[kind].pluralLabel.toLowerCase()} are`
  const where = project === undefined ? '' : ` for ${project}`
  const kindsWithCommand = Object.entries(index.kinds).filter(
    ([listedKind, kindInfo]) => (kind === undefined || listedKind === kind) && kindInfo.command !== undefined,
  )

  return (
    <Card>
      <CardContent className="grid gap-4">
        <p className="flex items-center gap-2 font-medium">
          <FileTextIcon className="size-4 text-muted-foreground" />
          {what} saved{where} yet.
        </p>
        {kindsWithCommand.length === 0 ? null : (
          <div className="grid gap-2 text-sm">
            <p className="text-muted-foreground">In Claude Code, inside the project, run one of these:</p>
            <ul className="grid gap-1.5">
              {kindsWithCommand.map(([listedKind, kindInfo]) => (
                <li key={listedKind} className="flex items-center gap-2">
                  <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">{kindInfo.command}</code>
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

const describeSelection = ({ kind, project }: Selection, index: IndexData) => {
  const what = kind === undefined ? 'Everything' : index.kinds[kind].pluralLabel

  return project === undefined ? (kind === undefined ? 'Everything saved' : what) : `${what} in ${project}`
}

type IndexPageProps = { index: IndexData; selection: Selection; now: Date }

export const IndexPage = ({ index, selection, now }: IndexPageProps) => {
  const kind = selection.kind !== undefined && Object.hasOwn(index.kinds, selection.kind) ? selection.kind : undefined
  const { project } = selection
  const isOfKind = (document: DocumentSummary) => kind === undefined || document.kind === kind
  const isOfProject = (document: DocumentSummary) => project === undefined || document.project === project
  const ofProject = index.documents.filter(isOfProject)
  const ofKind = index.documents.filter(isOfKind)
  const shown = ofProject.filter(isOfKind)
  const projects = [...new Set(index.documents.map(document => document.project))].sort()
  const days = [...new Set(shown.map(document => describeSavedAt(document.id).day))]
  const title = describeSelection({ kind, project }, index)

  return (
      <div className="grid gap-8 md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Filters" className="grid content-start gap-6 md:sticky md:top-22">
          <FilterGroup
            heading="Kind"
            links={[
              { href: indexAddress({ project }), label: 'All kinds', count: ofProject.length, isCurrent: kind === undefined },
              ...Object.entries(index.kinds).map(([listedKind, kindInfo]) => ({
                href: indexAddress({ kind: listedKind, project }),
                label: kindInfo.pluralLabel,
                count: ofProject.filter(document => document.kind === listedKind).length,
                isCurrent: kind === listedKind,
              })),
            ]}
          />
          <FilterGroup
            heading="Project"
            links={[
              { href: indexAddress({ kind }), label: 'All projects', count: ofKind.length, isCurrent: project === undefined },
              ...projects.map(listedProject => ({
                href: indexAddress({ kind, project: listedProject }),
                label: listedProject,
                count: ofKind.filter(document => document.project === listedProject).length,
                isCurrent: project === listedProject,
              })),
            ]}
          />
        </nav>
        <ViewTransition key={indexAddress({ kind, project })} name="index-list" share="auto" enter="auto" default="none">
        <div className="grid content-start gap-6">
          <h1 className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
            {title}
            <Badge variant="secondary" className="tabular-nums">{shown.length}</Badge>
          </h1>
          {shown.length === 0 ? (
            <EmptyState index={index} selection={{ kind, project }} />
          ) : (
            days.map(day => (
              <Card key={day ?? 'none'} className="gap-0 py-0">
                <CardHeader className="border-b py-3">
                  <CardTitle>
                    <h2 className="text-sm font-medium text-muted-foreground">{describeDay(day, now)}</h2>
                  </CardTitle>
                </CardHeader>
                <ul className="divide-y">
                  {shown
                    .filter(document => describeSavedAt(document.id).day === day)
                    .map(document => (
                      <DocumentRow key={documentAddress(document)} document={document} index={index} />
                    ))}
                </ul>
              </Card>
            ))
          )}
        </div>
        </ViewTransition>
      </div>
  )
}
