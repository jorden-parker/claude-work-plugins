import { Fragment, useId, type ReactNode } from 'react'

import { Checkbox } from '@/components/ui/checkbox'
import { parseBlocks, type Block, type ListItem } from '@/lib/parse-markdown'

const CODE_SPAN_PATTERN = /(`[^`\n]+`)/
const INLINE_PATTERN =
  /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(^|[\s(])(https?:\/\/[^\s<]+?)(?=[.,;:!?)]*(?:\s|$))/g

const linkClass = 'font-medium text-ds-blue-900 underline-offset-4 hover:underline'

const renderPlainInline = (text: string): ReactNode[] => {
  const nodes: ReactNode[] = []
  let lastEnd = 0

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const [whole, boldText, linkText, linkUrl, before, bareUrl] = match
    const start = match.index

    nodes.push(text.slice(lastEnd, start))
    if (boldText !== undefined) {
      nodes.push(<strong key={start} className="font-semibold">{renderPlainInline(boldText)}</strong>)
    } else if (linkText !== undefined) {
      nodes.push(<a key={start} href={linkUrl} rel="noreferrer" className={linkClass}>{linkText}</a>)
    } else {
      nodes.push(before, <a key={start} href={bareUrl} rel="noreferrer" className={linkClass}>{bareUrl}</a>)
    }
    lastEnd = start + whole.length
  }
  nodes.push(text.slice(lastEnd))

  return nodes.filter(node => node !== '')
}

const renderInline = (text: string): ReactNode =>
  text.split(CODE_SPAN_PATTERN).map((part, position) =>
    CODE_SPAN_PATTERN.test(part) ? (
      <code key={position} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em]">
        {part.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={position}>{renderPlainInline(part)}</Fragment>
    ),
  )

const DEPTH_INDENTS = ['', 'ml-6', 'ml-12', 'ml-18', 'ml-24']

type MarkdownProps = { text: string; onTick?: (taskNumber: number, isDone: boolean) => void }

const renderListItem = (item: ListItem, position: number, onTick: MarkdownProps['onTick'], idPrefix: string) => {
  const label = renderInline(item.text)

  if (item.task !== undefined) {
    const { isDone, number } = item.task
    const id = `${idPrefix}-task-${number}`

    return (
      <li key={position} className={`flex items-start gap-2.5 ${DEPTH_INDENTS[item.depth]}`}>
        <Checkbox
          id={id}
          checked={isDone}
          disabled={onTick === undefined}
          onCheckedChange={checked => onTick?.(number, checked === true)}
          className="mt-[0.2rem]"
        />
        <label htmlFor={id} className={isDone ? 'text-muted-foreground line-through decoration-1' : ''}>
          {label}
        </label>
      </li>
    )
  }

  return (
    <li key={position} className={`flex items-start gap-2.5 ${DEPTH_INDENTS[item.depth]}`}>
      {/\d/.test(item.marker) ? (
        <span className="min-w-4 text-right text-muted-foreground tabular-nums">{item.marker}</span>
      ) : (
        <span aria-hidden className="mt-[0.6rem] size-1.5 shrink-0 rounded-full bg-muted-foreground" />
      )}
      <span>{label}</span>
    </li>
  )
}

const renderBlock = (block: Block, position: number, onTick: MarkdownProps['onTick'], idPrefix: string) => {
  switch (block.type) {
    case 'code':
      return (
        <pre key={position} className="overflow-x-auto rounded-md border bg-muted p-3 font-mono text-[0.8125rem] leading-relaxed">
          <code>{block.text}</code>
        </pre>
      )
    case 'heading':
      return block.level === 3 ? (
        <h3 key={position} className="pt-2 text-sm font-semibold">{renderInline(block.text)}</h3>
      ) : (
        <h4 key={position} className="pt-1 text-sm font-medium text-muted-foreground">{renderInline(block.text)}</h4>
      )
    case 'list':
      return (
        <ul key={position} className="grid gap-1.5">
          {block.items.map((item, itemPosition) => renderListItem(item, itemPosition, onTick, idPrefix))}
        </ul>
      )
    case 'table':
      return (
        <div key={position} className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-muted-foreground">
              <tr>{block.header.map((cell, cellPosition) => <th key={cellPosition} className="px-3 py-2 font-medium">{renderInline(cell)}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowPosition) => (
                <tr key={rowPosition} className="border-t">
                  {row.map((cell, cellPosition) => <td key={cellPosition} className="px-3 py-2">{renderInline(cell)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'quote':
      return (
        <blockquote key={position} className="border-l-2 pl-3 text-muted-foreground">
          {renderInline(block.text)}
        </blockquote>
      )
    case 'paragraph':
      return <p key={position}>{renderInline(block.text)}</p>
  }
}

export const Markdown = ({ text, onTick }: MarkdownProps) => {
  const idPrefix = useId()

  return (
    <div className="grid gap-3 text-[0.9375rem] leading-relaxed">
      {parseBlocks(text).map((block, position) => renderBlock(block, position, onTick, idPrefix))}
    </div>
  )
}
