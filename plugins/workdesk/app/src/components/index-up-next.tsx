'use client'

import { PinIcon } from 'lucide-react'
import Link from 'next/link'

import { CopyButton } from '@/components/copy-button'
import { ToneDot } from '@/components/kind-badge'
import { PaperPal } from '@/components/paper-pal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { documentAddress, resumeCommandFor } from '@/lib/addresses'
import { fetchDocumentAhead, type IndexData } from '@/lib/api'
import { InlineTitle } from '@/lib/inline-title'
import { moodOf } from '@/lib/paper-pal'
import { plainTitleOf } from '@/lib/plain-title'
import { formatShortTimeLeft } from '@/lib/time-left'
import { NAV_FORWARD } from '@/lib/transitions'
import type { UpNextEntry } from '@/lib/up-next'

const STALE_QUIET_DAYS = 14

const staleDaysOf = (updatedAt: string | undefined, now: Date) => {
  if (updatedAt === undefined) {
    return undefined
  }
  const parsed = Date.parse(updatedAt)
  if (Number.isNaN(parsed)) {
    return undefined
  }
  const days = Math.floor((now.getTime() - parsed) / 86_400_000)

  return days >= STALE_QUIET_DAYS ? days : undefined
}

type UpNextStripProps = {
  entries: UpNextEntry[]
  index: IndexData
  now: Date
  pinnedAddress?: string
  onTogglePin: (address: string) => void
}

export const UpNextStrip = ({ entries, index, now, pinnedAddress, onTogglePin }: UpNextStripProps) => (
  <section aria-labelledby="up-next-heading">
    <Card className="gap-0 border-input py-0">
      <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border bg-muted/40 py-2.5">
        <CardTitle>
          <h2 id="up-next-heading" className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-foreground">
            Up next
          </h2>
        </CardTitle>
        <span aria-hidden="true" className="font-mono text-xs text-muted-foreground tabular-nums">
          {entries.length}
        </span>
      </CardHeader>
      <ul className="divide-y divide-border">
        {entries.map(({ document, pairedDocument }, position) => {
          const address = documentAddress(document)
          const kindInfo = index.kinds[document.kind]
          const isPinned = pinnedAddress === address
          const timeLeft =
            document.minutesLeft === undefined
              ? undefined
              : formatShortTimeLeft(document.minutesLeft, document.hasUnestimatedSteps)
          const staleDays = staleDaysOf(document.updatedAt, now)
          const resumeCommand = resumeCommandFor(document)

          return (
            <li
              key={address}
              className="pal-perch flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-muted/35"
            >
              <div className="flex min-w-[min(100%,14rem)] flex-1 items-start gap-3">
                <PaperPal seed={address} tone={kindInfo?.tone} mood={moodOf(document)} className="h-10 shrink-0" />
                <div className="grid min-w-0 flex-1 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={address}
                      transitionTypes={NAV_FORWARD}
                      onPointerEnter={() => fetchDocumentAhead(document)}
                      onFocus={() => fetchDocumentAhead(document)}
                      className="font-medium tracking-[-0.01em] text-foreground underline-offset-4 hover:underline"
                    >
                      <InlineTitle text={document.title} />
                    </Link>
                    {pairedDocument === undefined ? null : (
                      <Badge variant="outline" asChild className="bg-card">
                        <Link
                          href={documentAddress(pairedDocument)}
                          transitionTypes={NAV_FORWARD}
                          onPointerEnter={() => fetchDocumentAhead(pairedDocument)}
                          onFocus={() => fetchDocumentAhead(pairedDocument)}
                        >
                          <ToneDot tone={index.kinds[pairedDocument.kind]?.tone} />
                          <span>
                            Paired {index.kinds[pairedDocument.kind]?.label.toLowerCase() ?? pairedDocument.kind}:{' '}
                            <InlineTitle text={pairedDocument.title} />
                          </span>
                        </Link>
                      </Badge>
                    )}
                  </div>
                  {document.nextStep === undefined ? null : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      <InlineTitle text={document.nextStep.text} />
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {timeLeft === undefined ? null : (
                  <Badge variant="secondary" className="font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                    {timeLeft}
                  </Badge>
                )}
                {staleDays === undefined ? null : (
                  <Badge variant="outline" className="font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                    {staleDays}d quiet
                  </Badge>
                )}
                <Button
                  type="button"
                  variant={isPinned ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={isPinned}
                  aria-label={`${isPinned ? 'Pinned' : 'Pin'} ${plainTitleOf(document.title)}`}
                  title={isPinned ? 'Unpin from Up next' : 'Pin to top of Up next'}
                  onClick={() => onTogglePin(address)}
                >
                  <PinIcon data-icon="inline-start" />
                  {isPinned ? 'Pinned' : 'Pin'}
                </Button>
                <CopyButton
                  text={resumeCommand}
                  label="Resume"
                  variant={position === 0 ? 'default' : 'outline'}
                  spokenLabel={`Copy resume command for ${plainTitleOf(document.title)}`}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  </section>
)
