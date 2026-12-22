'use client'

import Link from 'next/link'
import { Children, isValidElement, useId, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { CopyButton } from '@/components/copy-button'
import { ToneDot } from '@/components/kind-badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LinkDetail } from '@/lib/api'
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

const numberTaskLines = (text: string) => {
  const taskByLine = new Map<number, TaskLineInfo>()
  let firstUntickedTopLevelLine: number | undefined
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
        if (isTopLevel && !isDone && firstUntickedTopLevelLine === undefined) {
          firstUntickedTopLevelLine = lineNumber
        }
      }
    }
  })

  return { taskByLine, firstUntickedTopLevelLine }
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

const DocumentChip = ({ reference, detail }: { reference: string; detail: LinkDetail }) => {
  const isAllDone = detail.progress !== undefined && detail.progress.done === detail.progress.total && detail.progress.total > 0

  return (
    <Link
      href={detail.href}
      transitionTypes={NAV_FORWARD}
      title={reference}
      onClick={event => event.stopPropagation()}
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/60 px-2 py-0.5 align-baseline text-[0.8125rem] text-foreground no-underline transition-colors hover:bg-accent"
    >
      <ToneDot tone={detail.tone} />
      <span className="min-w-0 font-medium">{detail.title}</span>
      {detail.progress === undefined ? null : (
        <span
          className={cn(
            'rounded-full px-1.5 py-px text-[0.6875rem] tabular-nums',
            isAllDone ? 'bg-ds-green-100 text-ds-green-900' : 'bg-background text-muted-foreground ring-1 ring-border',
          )}
        >
          {isAllDone ? 'All done' : `${detail.progress.done}/${detail.progress.total}`}
        </span>
      )}
    </Link>
  )
}

type MarkdownProps = {
  text: string
  links?: Record<string, string>
  linkDetails?: Record<string, LinkDetail>
  images?: Record<string, string>
  onTick?: (taskNumber: number, isDone: boolean) => void
  highlightFirstUnticked?: boolean
  hideCompleted?: boolean
}

export const Markdown = ({
  text,
  links = {},
  linkDetails = {},
  images = {},
  onTick,
  highlightFirstUnticked = false,
  hideCompleted = false,
}: MarkdownProps) => {
  const idPrefix = useId()
  const { taskByLine, firstUntickedTopLevelLine } = numberTaskLines(text)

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
    img: ({ node: _node, src, alt, ...props }) => {
      const address = typeof src === 'string' && Object.hasOwn(images, src) ? images[src] : undefined
      const image = <img className="max-h-[36rem] max-w-full rounded-md border" src={address ?? src} alt={alt} {...props} />

      return address === undefined ? (
        image
      ) : (
        <a
          href={address}
          target="_blank"
          rel="noreferrer"
          title="Open in full size"
          className="inline-block"
          onClick={event => event.stopPropagation()}
        >
          {image}
        </a>
      )
    },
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
            ? 'grid grid-cols-1 gap-2.5 [&_ul]:mt-1.5 [&_ul]:ml-6.5 [&_ul:not(.contains-task-list)]:text-[0.875rem] [&_ul:not(.contains-task-list)]:text-muted-foreground'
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
      const isNextUp = highlightFirstUnticked && lineNumber === firstUntickedTopLevelLine

      return (
        <li
          data-next-up={isNextUp ? 'true' : undefined}
          className={cn(isNextUp && '-mx-2.5 rounded-md border-l-2 border-ds-blue-700 bg-ds-blue-100/40 px-2.5 py-2')}
          {...props}
        >
          <div className="flex items-start gap-2.5">
            <Checkbox
              id={id}
              aria-labelledby={labelId}
              checked={task.isDone}
              disabled={onTick === undefined}
              onCheckedChange={isChecked => onTick?.(task.number, isChecked === true)}
              className="mt-[0.2rem]"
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

  return (
    <div className="grid grid-cols-1 gap-3 text-[0.9375rem] leading-relaxed [&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em]">
      <ReactMarkdown remarkPlugins={[remarkGfm, showHtmlAsText, linkSavedDocuments(pageByReference)]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
