'use client'

import Link from 'next/link'
import { Children, isValidElement, useId, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { CopyButton } from '@/components/copy-button'
import { PaperPal } from '@/components/paper-pal'
import { Screenshot } from '@/components/screenshot'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LinkDetail } from '@/lib/api'
import { InlineTitle } from '@/lib/inline-title'
import { isAllDone, moodOf, type Mood } from '@/lib/paper-pal'
import { readTaskLines, stepAnchor } from '@/lib/task-lines'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const REFERENCE_PATTERN = /(#[a-z][a-z0-9-]*:[a-z0-9-]+)/
const STEP_PATTERN = /(\b[Ss]tep \d+\b)/

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] }

const showHtmlAsText = () => (tree: MarkdownNode) => {
  const visit = (node: MarkdownNode) => {
    if (node.type === 'html') {
      node.type = 'text'
    }
    node.children?.forEach(visit)
  }
  visit(tree)
}

const linkNames = (names: RegExp, addressOf: (name: string) => string | undefined) => () => (tree: MarkdownNode) => {
  const visit = (node: MarkdownNode) => {
    if (node.type === 'link') {
      return
    }
    node.children = node.children?.flatMap(child =>
      child.type === 'text'
        ? (child.value ?? '').split(names).map(part => {
            const text = { type: 'text', value: part }
            const url = addressOf(part)

            return url === undefined ? text : { type: 'link', url, children: [text] }
          })
        : [child],
    )
    node.children?.forEach(visit)
  }
  visit(tree)
}

type ElementNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: ElementNode[] }

const wordsOf = (node: ElementNode): string => node.value ?? (node.children ?? []).map(wordsOf).join('')

const elementsNamed = (node: ElementNode, ...tagNames: string[]): ElementNode[] =>
  (node.children ?? []).flatMap(child => (tagNames.includes(child.tagName ?? '') ? [child] : elementsNamed(child, ...tagNames)))

const labelTableCells = () => (tree: ElementNode) => {
  for (const table of elementsNamed(tree, 'table')) {
    const columns = elementsNamed(table, 'th').map(wordsOf)

    table.properties = { ...table.properties, dataColumns: columns.length }
    for (const row of elementsNamed(table, 'tr')) {
      elementsNamed(row, 'td').forEach((cell, position) => {
        cell.properties = { ...cell.properties, dataLabel: columns[position] }
      })
    }
  }
}

const tagNameOf = (child: ReactNode) =>
  isValidElement<ExtraProps>(child) ? child.props.node?.tagName : undefined

const extractText = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('')
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children)
  }
  return ''
}

const singleTextChild = (children: ReactNode): string | undefined => {
  if (typeof children === 'string') {
    return children
  }
  if (Array.isArray(children) && children.length === 1 && typeof children[0] === 'string') {
    return children[0]
  }
  return undefined
}

export const linkClass = 'font-medium text-ds-blue-900 underline-offset-4 hover:underline'

const DocumentChip = ({ reference, detail }: { reference: string; detail: LinkDetail }) => (
  <Link
    href={detail.href}
    transitionTypes={NAV_FORWARD}
    title={reference}
    onClick={event => event.stopPropagation()}
    className="pal-perch inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-md border border-border bg-card px-2 py-0.5 align-middle text-[0.8125rem] text-foreground no-underline shadow-(--surface-shadow) transition-colors hover:border-input hover:bg-muted"
  >
    <PaperPal seed={detail.href} tone={detail.tone} mood={moodOf(detail)} className="h-5" />
    <span className="min-w-[min(100%,8ch)] flex-1 font-medium">
      <InlineTitle text={detail.title} />
    </span>
    {detail.progress === undefined ? null : (
      <span
        className={cn(
          'rounded-full px-1.5 py-px font-mono text-[0.6875rem] tabular-nums',
          isAllDone(detail.progress)
            ? 'bg-ds-green-100 text-ds-green-900'
            : 'bg-background text-muted-foreground ring-1 ring-border',
        )}
      >
        {isAllDone(detail.progress) ? 'All done' : `${detail.progress.done}/${detail.progress.total}`}
      </span>
    )}
  </Link>
)

type TrailWalker = { seed: string; tone?: string; mood: Mood }

const TrailPal = ({ walker, stop }: { walker: TrailWalker; stop: string }) => {
  const [firstStop] = useState(stop)

  return (
    <span aria-hidden="true" data-part="trail-pal" className="trail-pal pal-perch">
      <PaperPal key={stop} {...walker} className={cn('h-11', stop !== firstStop && 'pal-hop')} />
    </span>
  )
}

const FinishFlag = ({ isReached }: { isReached: boolean }) => (
  <div aria-hidden="true" data-part="finish" data-stop={isReached ? 'here' : undefined} className="flex h-12 items-end px-3">
    <svg viewBox="0 0 28 36" className="h-10 overflow-visible">
      <path d="M3 35V2" className="stroke-foreground" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M4 3H26L20 10.5L26 18H4Z" className={isReached ? 'fill-ds-green-700' : 'fill-muted stroke-foreground/45'} />
      <path d="M4 3h5.5v7.5H4ZM9.5 10.5H15V18H9.5ZM15 3h5.5v7.5H15Z" className="fill-foreground/70" />
    </svg>
  </div>
)

type MarkdownProps = {
  text: string
  links?: Record<string, string>
  linkDetails?: Record<string, LinkDetail>
  images?: Record<string, string>
  onTick?: (taskNumber: number, isDone: boolean) => void
  highlightNextStep?: boolean
  stepDependencies?: Record<string, number[]>
  hideCompleted?: boolean
  walker?: TrailWalker
  anchor?: string
  stepAnchors?: Record<string, string>
}

export const Markdown = ({
  text,
  links = {},
  linkDetails = {},
  images = {},
  onTick,
  highlightNextStep = false,
  stepDependencies = {},
  hideCompleted = false,
  walker,
  anchor,
  stepAnchors = {},
}: MarkdownProps) => {
  const idPrefix = useId()
  const suppressedTaskRef = useRef<number | null>(null)
  const { taskByLine, nextStep } = readTaskLines(text, stepDependencies)
  const nextStepLine = nextStep?.lineNumber

  const pageByReference: Record<string, string> = { ...links }
  for (const [reference, detail] of Object.entries(linkDetails)) {
    pageByReference[reference] = detail.href
  }

  const components: Components = {
    h1: ({ node: _node, ...props }) => <h3 className="pt-2 font-heading text-base font-semibold tracking-(--heading-tracking)" {...props} />,
    h2: ({ node: _node, ...props }) => <h3 className="pt-2 font-heading text-base font-semibold tracking-(--heading-tracking)" {...props} />,
    h3: ({ node: _node, ...props }) => (
      <h3
        className="mt-3 border-t border-border pt-3 font-heading text-[0.9375rem] font-semibold tracking-(--heading-tracking) first:mt-0 first:border-t-0 first:pt-0"
        {...props}
      />
    ),
    h4: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h5: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h6: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    strong: ({ node: _node, ...props }) => <strong className="font-semibold text-foreground" {...props} />,
    a: ({ node: _node, href, children, ...props }) => {
      const reference = singleTextChild(children)
      if (reference !== undefined && Object.hasOwn(linkDetails, reference)) {
        return <DocumentChip reference={reference} detail={linkDetails[reference]} />
      }
      if (href?.startsWith('/doc?')) {
        return (
          <Link
            href={href}
            transitionTypes={NAV_FORWARD}
            className={linkClass}
            onClick={event => event.stopPropagation()}
            {...props}
          >
            {children}
          </Link>
        )
      }
      return (
        <a
          href={href}
          rel="noreferrer"
          className={cn(linkClass, href?.startsWith('#') && 'whitespace-nowrap')}
          onClick={event => event.stopPropagation()}
          {...props}
        >
          {children}
        </a>
      )
    },
    img: ({ node: _node, src, alt, ...props }) =>
      typeof src === 'string' && Object.hasOwn(images, src) ? (
        <Screenshot address={images[src]} description={alt ?? ''} />
      ) : (
        <img className="max-w-full rounded-lg border border-border" src={src} alt={alt} {...props} />
      ),
    hr: () => <Separator />,
    blockquote: ({ node: _node, ...props }) => <blockquote className="border-l-2 border-border pl-4 text-muted-foreground" {...props} />,
    pre: ({ node: _node, children, ...props }) => {
      const codeText = extractText(children).replace(/\n$/, '')

      return (
        <div className="group/code relative">
          <pre
            className="rounded-lg border border-border bg-muted p-3.5 pr-20 wrap-anywhere whitespace-pre-wrap font-mono text-[0.8125rem] leading-relaxed text-foreground"
            {...props}
          >
            {children}
          </pre>
          <CopyButton
            text={codeText}
            label="Copy"
            spokenLabel="Copy code block"
            variant="ghost"
            className="absolute top-1.5 right-1.5 h-7 bg-muted px-2.5 text-xs text-muted-foreground hover:bg-accent"
          />
        </div>
      )
    },
    ul: ({ node: _node, className, ...props }) => (
      <ul
        className={
          className?.includes('contains-task-list')
            ? 'contains-task-list grid grid-cols-1 gap-2.5 [&_ul]:mt-2 [&_ul]:ml-9.5 [&_ul:not(.contains-task-list)]:text-[0.875rem] [&_ul:not(.contains-task-list)]:text-muted-foreground'
            : 'ml-6 grid list-disc grid-cols-1 gap-1.5 [&_ul]:mt-1.5'
        }
        {...props}
      />
    ),
    ol: ({ node: _node, ...props }) => (
      <ol className="ml-6 grid list-decimal grid-cols-1 gap-1.5 marker:font-mono marker:text-xs marker:text-muted-foreground [&_ul]:mt-1.5" {...props} />
    ),
    li: ({ node, className, children, ...props }) => {
      const lineNumber = node?.position?.start.line ?? -1
      const task = taskByLine.get(lineNumber)

      if (!className?.includes('task-list-item') || task === undefined) {
        return <li className="pl-1 marker:text-muted-foreground" {...props}>{children}</li>
      }
      if (hideCompleted && task.isTopLevel && task.isDone && !task.hasOpenSubtasks) {
        return null
      }
      const parts = Children.toArray(children)
      const isNestedList = (child: ReactNode) => ['ul', 'ol'].includes(tagNameOf(child) ?? '')
      const isBlockChild = (child: ReactNode) => ['pre', 'blockquote', 'ul', 'ol', 'table'].includes(tagNameOf(child) ?? '')
      const inlineParts = parts.filter(child => !isBlockChild(child))
      const blockParts = parts.filter(isBlockChild)
      const id = `${idPrefix}-task-${task.number}`
      const labelId = `${id}-label`
      const isNextUp = highlightNextStep && lineNumber === nextStepLine
      const isStop = walker !== undefined && task.isTopLevel

      return (
        <li
          id={isStop && anchor !== undefined ? stepAnchor(anchor, task.stepNumber) : undefined}
          data-next-up={isNextUp ? 'true' : undefined}
          data-stop={!isStop ? undefined : isNextUp ? 'here' : task.isDone && !task.hasOpenSubtasks ? 'done' : 'ahead'}
          className={cn(isStop && 'trail-stop')}
          {...props}
        >
          <div className={cn('flex items-start', isStop ? 'gap-3.5' : 'gap-2.5')}>
            <Checkbox
              id={id}
              aria-labelledby={labelId}
              checked={task.isDone}
              disabled={onTick === undefined}
              onClickCapture={event => {
                if (suppressedTaskRef.current === task.number) {
                  suppressedTaskRef.current = null
                  event.preventDefault()
                }
              }}
              onCheckedChange={isChecked => onTick?.(task.number, isChecked === true)}
              className={isStop ? 'trail-station size-6 border-2' : 'mt-[0.2rem]'}
            />
            <label
              id={labelId}
              htmlFor={id}
              onClickCapture={event => {
                if (event.target instanceof Element && event.target.closest('a, button')) {
                  suppressedTaskRef.current = task.number
                  queueMicrotask(() => {
                    if (suppressedTaskRef.current === task.number) {
                      suppressedTaskRef.current = null
                    }
                  })
                }
              }}
              onClick={event => {
                if ((event.target as Element).closest('a, button')) {
                  return
                }
                if ((window.getSelection()?.toString().trim() ?? '') !== '') {
                  event.preventDefault()
                  return
                }
                if (onTick !== undefined) {
                  event.preventDefault()
                  onTick(task.number, !task.isDone)
                }
              }}
              className={cn(
                'min-w-0 transition-colors duration-200',
                onTick !== undefined && 'cursor-pointer',
                task.isDone && 'text-muted-foreground line-through decoration-1',
              )}
            >
              {inlineParts}
            </label>
          </div>
          {blockParts.map((child, position) =>
            isNestedList(child) ? (
              child
            ) : (
              <div key={position} className={cn('mt-2 grid grid-cols-1 gap-2', isStop ? 'ml-9.5' : 'ml-6.5')}>
                {child}
              </div>
            ),
          )}
        </li>
      )
    },
    input: () => null,
    table: ({ node: _node, ...props }) => (
      <div className="table-frame rounded-lg border border-border">
        <Table role="table" {...props} />
      </div>
    ),
    thead: ({ node: _node, ...props }) => <TableHeader role="rowgroup" className="bg-muted/60" {...props} />,
    tbody: ({ node: _node, ...props }) => <TableBody role="rowgroup" {...props} />,
    tr: ({ node: _node, ...props }) => <TableRow role="row" {...props} />,
    th: ({ node: _node, ...props }) => (
      <TableHead role="columnheader" className="px-3 font-mono text-xs font-medium text-muted-foreground" {...props} />
    ),
    td: ({ node: _node, ...props }) => <TableCell role="cell" className="px-3 py-2.5 align-top whitespace-normal" {...props} />,
  }

  const isFinished = walker?.mood === 'proud'
  const stop = isFinished ? 'finish' : nextStepLine === undefined || !highlightNextStep ? undefined : String(nextStepLine)

  return (
    <div
      data-tone={walker?.tone}
      className={cn(
        'grid grid-cols-1 gap-3 text-[0.9375rem] leading-relaxed [&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:border [&_:not(pre)>code]:border-border/70 [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.83em]',
        walker !== undefined && 'trail',
      )}
    >
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          showHtmlAsText,
          linkNames(REFERENCE_PATTERN, name => (Object.hasOwn(pageByReference, name) ? pageByReference[name] : undefined)),
          linkNames(STEP_PATTERN, name => {
            const address = stepAnchors[name.replace(/\D/g, '')]

            return address === undefined || !name.match(STEP_PATTERN) ? undefined : `#${address}`
          }),
        ]}
        rehypePlugins={[labelTableCells]}
        components={components}
      >
        {text}
      </ReactMarkdown>
      {walker === undefined ? null : <FinishFlag isReached={isFinished} />}
      {walker === undefined || stop === undefined ? null : <TrailPal walker={walker} stop={stop} />}
    </div>
  )
}
