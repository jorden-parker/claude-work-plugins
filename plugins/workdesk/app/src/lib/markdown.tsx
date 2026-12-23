'use client'

import Link from 'next/link'
import { Children, isValidElement, useId, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { CopyButton } from '@/components/copy-button'
import { PaperPal } from '@/components/paper-pal'
import { Screenshot } from '@/components/screenshot'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LinkDetail } from '@/lib/api'
import { isAllDone, moodOf, type Mood } from '@/lib/paper-pal'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const CODE_FENCE_PATTERN = /^\s*(```|~~~)/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/
const LEADING_INDENT_PATTERN = /^\S/

const REFERENCE_PATTERN = /(#[a-z][a-z0-9-]*:[a-z0-9-]+)/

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

const linkSavedDocuments = (pageByReference: Record<string, string>) => () => (tree: MarkdownNode) => {
  const visit = (node: MarkdownNode) => {
    if (node.type === 'link') {
      return
    }
    node.children = node.children?.flatMap(child =>
      child.type === 'text'
        ? (child.value ?? '').split(REFERENCE_PATTERN).map(part =>
            Object.hasOwn(pageByReference, part)
              ? { type: 'link', url: pageByReference[part], children: [{ type: 'text', value: part }] }
              : { type: 'text', value: part },
          )
        : [child],
    )
    node.children?.forEach(visit)
  }
  visit(tree)
}

type TaskLineInfo = { number: number; isDone: boolean; isTopLevel: boolean }

const numberTaskLines = (text: string, stepDependencies: Record<string, number[]>) => {
  const taskByLine = new Map<number, TaskLineInfo>()
  const steps: { lineNumber: number; isDone: boolean }[] = []
  let isInCodeFence = false

  text.split('\n').forEach((line, index) => {
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    } else if (!isInCodeFence) {
      const [, doneMark] = TASK_LINE_PATTERN.exec(line) ?? []
      if (doneMark !== undefined) {
        const lineNumber = index + 1
        const isDone = doneMark !== ' '
        const isTopLevel = LEADING_INDENT_PATTERN.test(line)
        taskByLine.set(lineNumber, { number: taskByLine.size, isDone, isTopLevel })
        if (isTopLevel) {
          steps.push({ lineNumber, isDone })
        }
      }
    }
  })

  const nextStep = steps.find(
    ({ isDone }, position) =>
      !isDone && (stepDependencies[position + 1] ?? []).every(neededStep => steps[neededStep - 1]?.isDone !== false),
  )

  return { taskByLine, nextStepLine: nextStep?.lineNumber }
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
    className="pal-perch inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 align-middle text-[0.8125rem] text-foreground no-underline transition-colors hover:bg-accent"
  >
    <PaperPal seed={detail.href} tone={detail.tone} mood={moodOf(detail)} className="h-5" />
    <span className="min-w-[min(100%,8ch)] flex-1 font-medium">{detail.title}</span>
    {detail.progress === undefined ? null : (
      <span
        className={cn(
          'rounded-full px-1.5 py-px text-[0.6875rem] tabular-nums',
          isAllDone(detail.progress) ? 'bg-ds-green-100 text-ds-green-900' : 'bg-background text-muted-foreground ring-1 ring-border',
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
      <path d="M3 35V2" className="stroke-foreground" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M4 3H26L20 10.5L26 18H4Z" className={isReached ? 'fill-ds-green-700' : 'fill-muted stroke-foreground/50'} />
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
}: MarkdownProps) => {
  const idPrefix = useId()
  const { taskByLine, nextStepLine } = numberTaskLines(text, stepDependencies)

  const pageByReference: Record<string, string> = { ...links }
  for (const [reference, detail] of Object.entries(linkDetails)) {
    pageByReference[reference] = detail.href
  }

  const components: Components = {
    h1: ({ node: _node, ...props }) => <h3 className="pt-2 text-base font-semibold tracking-tight" {...props} />,
    h2: ({ node: _node, ...props }) => <h3 className="pt-2 text-base font-semibold tracking-tight" {...props} />,
    h3: ({ node: _node, ...props }) => (
      <h3
        className="mt-3 border-t pt-3 text-[0.9375rem] font-semibold tracking-tight first:mt-0 first:border-t-0 first:pt-0"
        {...props}
      />
    ),
    h4: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h5: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h6: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    strong: ({ node: _node, ...props }) => <strong className="font-semibold" {...props} />,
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
          className={linkClass}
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
        <img className="max-w-full rounded-md border" src={src} alt={alt} {...props} />
      ),
    hr: () => <Separator />,
    blockquote: ({ node: _node, ...props }) => <blockquote className="border-l-2 pl-4 text-muted-foreground italic" {...props} />,
    pre: ({ node: _node, children, ...props }) => {
      const codeText = extractText(children).replace(/\n$/, '')

      return (
        <div className="group/code relative">
          <pre
            className="overflow-x-auto rounded-md border bg-muted p-3 pr-20 font-mono text-[0.8125rem] leading-relaxed"
            {...props}
          >
            {children}
          </pre>
          <CopyButton
            text={codeText}
            label="Copy"
            spokenLabel="Copy code block"
            variant="ghost"
            className="absolute top-px right-px h-10 bg-muted px-3 text-xs text-muted-foreground dark:hover:bg-muted"
          />
        </div>
      )
    },
    ul: ({ node: _node, className, ...props }) => (
      <ul
        className={
          className?.includes('contains-task-list')
            ? 'grid grid-cols-1 gap-2.5 [&_ul]:mt-2 [&_ul]:ml-9.5 [&_ul:not(.contains-task-list)]:text-[0.875rem] [&_ul:not(.contains-task-list)]:text-muted-foreground'
            : 'ml-6 grid list-disc grid-cols-1 gap-1.5 [&_ul]:mt-1.5'
        }
        {...props}
      />
    ),
    ol: ({ node: _node, ...props }) => <ol className="ml-6 grid list-decimal grid-cols-1 gap-1.5 marker:text-muted-foreground [&_ul]:mt-1.5" {...props} />,
    li: ({ node, className, children, ...props }) => {
      const lineNumber = node?.position?.start.line ?? -1
      const task = taskByLine.get(lineNumber)

      if (!className?.includes('task-list-item') || task === undefined) {
        return <li className="pl-1 marker:text-muted-foreground" {...props}>{children}</li>
      }
      if (hideCompleted && task.isTopLevel && task.isDone) {
        return null
      }
      const parts = Children.toArray(children)
      const isNestedList = (child: ReactNode) => ['ul', 'ol'].includes(tagNameOf(child) ?? '')
      const id = `${idPrefix}-task-${task.number}`
      const labelId = `${id}-label`
      const isNextUp = highlightNextStep && lineNumber === nextStepLine
      const isStop = walker !== undefined && task.isTopLevel

      return (
        <li
          data-next-up={isNextUp ? 'true' : undefined}
          data-stop={!isStop ? undefined : isNextUp ? 'here' : task.isDone ? 'done' : 'ahead'}
          className={cn(isStop && 'trail-stop')}
          {...props}
        >
          <div className={cn('flex items-start', isStop ? 'gap-3.5' : 'gap-2.5')}>
            <Checkbox
              id={id}
              aria-labelledby={labelId}
              checked={task.isDone}
              disabled={onTick === undefined}
              onCheckedChange={isChecked => onTick?.(task.number, isChecked === true)}
              className={isStop ? 'trail-station size-6 border-2' : 'mt-[0.2rem]'}
            />
            <label
              id={labelId}
              onClick={event => {
                if (onTick !== undefined && !(event.target as Element).closest('a')) {
                  onTick(task.number, !task.isDone)
                }
              }}
              className={cn(
                'min-w-0 transition-colors duration-300',
                onTick !== undefined && 'cursor-pointer',
                task.isDone && 'text-muted-foreground line-through decoration-1',
              )}
            >
              {parts.filter(child => !isNestedList(child))}
            </label>
          </div>
          {parts.filter(isNestedList)}
        </li>
      )
    },
    input: () => null,
    table: ({ node: _node, ...props }) => (
      <div className="rounded-md border">
        <Table {...props} />
      </div>
    ),
    thead: ({ node: _node, ...props }) => <TableHeader className="bg-muted" {...props} />,
    tbody: ({ node: _node, ...props }) => <TableBody {...props} />,
    tr: ({ node: _node, ...props }) => <TableRow {...props} />,
    th: ({ node: _node, ...props }) => <TableHead className="px-3 text-muted-foreground" {...props} />,
    td: ({ node: _node, ...props }) => <TableCell className="px-3 whitespace-normal" {...props} />,
  }

  const isFinished = walker?.mood === 'proud'
  const stop = isFinished ? 'finish' : nextStepLine === undefined || !highlightNextStep ? undefined : String(nextStepLine)

  return (
    <div
      data-tone={walker?.tone}
      className={cn(
        'grid grid-cols-1 gap-3 text-[0.9375rem] leading-relaxed [&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em]',
        walker !== undefined && 'trail',
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, showHtmlAsText, linkSavedDocuments(pageByReference)]} components={components}>
        {text}
      </ReactMarkdown>
      {walker === undefined ? null : <FinishFlag isReached={isFinished} />}
      {walker === undefined || stop === undefined ? null : <TrailPal walker={walker} stop={stop} />}
    </div>
  )
}
