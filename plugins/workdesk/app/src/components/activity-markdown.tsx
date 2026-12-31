'use client'

import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { cn } from '@/lib/utils'

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] }

const showHtmlAsText = () => (tree: MarkdownNode) => {
  const visit = (node: MarkdownNode) => {
    if (node.type === 'html') {
      node.type = 'text'
    }
    node.children?.forEach(visit)
  }
  visit(tree)
}

const isSafeHref = (href: string | undefined): boolean => {
  if (!href) return false
  const trimmed = href.trim()
  if (!/^https?:\/\//i.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

const components: Components = {
  h1: ({ node: _node, ...props }) => <p className="font-semibold text-foreground" {...props} />,
  h2: ({ node: _node, ...props }) => <p className="font-semibold text-foreground" {...props} />,
  h3: ({ node: _node, ...props }) => <p className="font-semibold text-foreground" {...props} />,
  p: ({ node: _node, ...props }) => <p className="wrap-anywhere" {...props} />,
  ul: ({ node: _node, ...props }) => <ul className="grid list-disc gap-0.5 pl-4" {...props} />,
  ol: ({ node: _node, ...props }) => <ol className="grid list-decimal gap-0.5 pl-4" {...props} />,
  li: ({ node: _node, ...props }) => <li className="wrap-anywhere" {...props} />,
  blockquote: ({ node: _node, ...props }) => (
    <blockquote className="border-l-2 border-border pl-2.5 text-muted-foreground" {...props} />
  ),
  pre: ({ node: _node, ...props }) => (
    <pre
      className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/60 px-2.5 py-2 font-mono text-[0.6875rem] leading-snug text-foreground"
      {...props}
    />
  ),
  code: ({ node: _node, className, ...props }) => {
    const isBlock = Boolean(className)
    return (
      <code
        className={cn(
          isBlock
            ? 'font-mono text-[0.6875rem]'
            : 'rounded-sm border border-border/70 bg-muted px-1 py-0.5 font-mono text-[0.92em] text-foreground',
          className,
        )}
        {...props}
      />
    )
  },
  img: ({ node: _node, alt }) => (
    <span className="text-muted-foreground">{alt ? `[image: ${alt}]` : '[image]'}</span>
  ),
  a: ({ node: _node, href, children, ...props }) =>
    isSafeHref(href) ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-ds-blue-900 underline underline-offset-2 hover:opacity-80"
        {...props}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
}

export const ActivityMarkdown = ({
  text,
  className,
}: {
  text: string
  className?: string
}) => (
  <div className={cn('grid min-w-0 grid-cols-1 gap-1.5 leading-relaxed text-foreground wrap-anywhere', className)}>
    <ReactMarkdown remarkPlugins={[remarkGfm, showHtmlAsText]} components={components}>
      {text}
    </ReactMarkdown>
  </div>
)
