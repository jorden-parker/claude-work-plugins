export const plainTitleOf = (title: string): string => title.replace(/`([^`]+)`/g, '$1')

const INLINE_CODE_PATTERN = /(`[^`]+`)/g

export const InlineTitle = ({ text }: { text: string }) => {
  if (!text.includes('`')) {
    return <>{text}</>
  }

  return (
    <>
      {text.split(INLINE_CODE_PATTERN).map((part, position) =>
        part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
          <code
            key={position}
            className="rounded-sm bg-muted px-[0.22em] py-[0.04em] font-mono text-[0.85em] font-medium tracking-normal ring-1 ring-border/60"
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  )
}
