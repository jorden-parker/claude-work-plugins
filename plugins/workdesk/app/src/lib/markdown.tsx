import { Children, isValidElement, useId, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const CODE_FENCE_PATTERN = /^\s*(```|~~~)/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/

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

const numberTaskLines = (text: string) => {
  const taskByLine = new Map<number, { number: number; isDone: boolean }>()
  let isInCodeFence = false

  text.split('\n').forEach((line, index) => {
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    } else if (!isInCodeFence) {
      const [, doneMark] = TASK_LINE_PATTERN.exec(line) ?? []
      if (doneMark !== undefined) {
        taskByLine.set(index + 1, { number: taskByLine.size, isDone: doneMark !== ' ' })
      }
    }
  })

  return taskByLine
}

const tagNameOf = (child: ReactNode) =>
  isValidElement<ExtraProps>(child) ? child.props.node?.tagName : undefined

export const linkClass = 'font-medium text-ds-blue-900 underline-offset-4 hover:underline'

type MarkdownProps = {
  text: string
  links?: Record<string, string>
  onTick?: (taskNumber: number, isDone: boolean) => void
}

export const Markdown = ({ text, links = {}, onTick }: MarkdownProps) => {
  const idPrefix = useId()
  const taskByLine = numberTaskLines(text)

  const components: Components = {
    h1: ({ node: _node, ...props }) => <h3 className="pt-2 text-base font-semibold tracking-tight" {...props} />,
    h2: ({ node: _node, ...props }) => <h3 className="pt-2 text-base font-semibold tracking-tight" {...props} />,
    h3: ({ node: _node, ...props }) => <h3 className="pt-2 text-sm font-semibold tracking-tight" {...props} />,
    h4: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h5: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    h6: ({ node: _node, ...props }) => <h4 className="pt-1 text-sm font-medium text-muted-foreground" {...props} />,
    strong: ({ node: _node, ...props }) => <strong className="font-semibold" {...props} />,
    a: ({ node: _node, ...props }) => <a rel="noreferrer" className={linkClass} {...props} />,
    img: ({ node: _node, ...props }) => <img className="max-w-full rounded-md border" {...props} />,
    hr: () => <Separator />,
    blockquote: ({ node: _node, ...props }) => <blockquote className="border-l-2 pl-4 text-muted-foreground italic" {...props} />,
    pre: ({ node: _node, ...props }) => (
      <pre className="overflow-x-auto rounded-md border bg-muted p-3 font-mono text-[0.8125rem] leading-relaxed" {...props} />
    ),
    ul: ({ node: _node, className, ...props }) => (
      <ul
        className={className?.includes('contains-task-list') ? 'grid gap-1.5 [&_ul]:mt-1.5 [&_ul]:ml-6.5' : 'ml-6 grid list-disc gap-1.5 [&_ul]:mt-1.5'}
        {...props}
      />
    ),
    ol: ({ node: _node, ...props }) => <ol className="ml-6 grid list-decimal gap-1.5 marker:text-muted-foreground [&_ul]:mt-1.5" {...props} />,
    li: ({ node, className, children, ...props }) => {
      const task = taskByLine.get(node?.position?.start.line ?? -1)

      if (!className?.includes('task-list-item') || task === undefined) {
        return <li className="pl-1 marker:text-muted-foreground" {...props}>{children}</li>
      }
      const parts = Children.toArray(children)
      const isNestedList = (child: ReactNode) => ['ul', 'ol'].includes(tagNameOf(child) ?? '')
      const id = `${idPrefix}-task-${task.number}`

      return (
        <li {...props}>
          <div className="flex items-start gap-2.5">
            <Checkbox
              id={id}
              checked={task.isDone}
              disabled={onTick === undefined}
              onCheckedChange={isChecked => onTick?.(task.number, isChecked === true)}
              className="mt-[0.2rem]"
            />
            <label htmlFor={id} className={cn('transition-colors duration-300', task.isDone && 'text-muted-foreground line-through decoration-1')}>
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
    <div className="grid gap-3 text-[0.9375rem] leading-relaxed [&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em]">
      <ReactMarkdown remarkPlugins={[remarkGfm, showHtmlAsText, linkSavedDocuments(links)]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
