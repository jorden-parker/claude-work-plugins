'use client'

import { ChevronDownIcon, ChevronUpIcon, PartyPopperIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import type { Progress as ProgressCount, Section } from '@/lib/api'
import { Markdown } from '@/lib/markdown'
import { moodOf } from '@/lib/paper-pal'
import { describeTimeLeft } from '@/lib/time-left'
import { cn } from '@/lib/utils'

const READING_LINE = 0.35

export type PalLook = { seed: string; tone?: string }

export const ChecklistProgress = ({ done, total, timeLeft }: ProgressCount & { timeLeft?: string }) =>
  total === 0 ? null : (
    <div className="grid grid-cols-1 justify-items-start gap-2">
      <Progress value={(done / total) * 100} className="h-1.5 w-32 max-w-full" aria-label={`${done} of ${total} done`} />
      <span className="font-mono text-xs text-muted-foreground tabular-nums">
        {done} of {total} done
      </span>
      {timeLeft === undefined ? null : (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{timeLeft}</span>
      )}
      {done === total ? (
        <Badge className="pop-in border-transparent bg-ds-green-100 text-ds-green-900">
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

export const SheetSection = ({ section, anchor, stepAnchors, isPaired, pal, onTick }: SheetSectionProps) => {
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
        <h2 id={anchor} className="font-heading text-base leading-snug font-semibold tracking-(--heading-tracking) text-foreground">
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

export const AttributeField = ({ section, anchor }: { section: Section; anchor: string }) => (
  <section aria-labelledby={anchor} className="grid grid-cols-1 gap-1.5 py-3 first:pt-0 last:pb-0">
    <div className="flex items-center justify-between gap-2">
      <h2 id={anchor} className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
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

export const Outline = ({ sections, tone }: { sections: { section: Section; sectionNumber: number }[]; tone?: string }) => {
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
