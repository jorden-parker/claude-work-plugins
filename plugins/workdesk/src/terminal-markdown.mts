// Zero-dependency ANSI terminal Markdown renderer for interactive TTY output.
// Automatically disabled when stdout is not a TTY, when NO_COLOR is set, or
// when callers explicitly pass `color: false` so piped output and clipboard
// copies always remain pure raw Markdown.

const ESC = String.fromCharCode(0x1b)
const BEL = String.fromCharCode(0x07)
const NUL = String.fromCharCode(0x00)
const LINK_TOKEN_PATTERN = new RegExp(`${NUL}L(\\d+)${NUL}`, 'g')
const CODE_TOKEN_PATTERN = new RegExp(`${NUL}C(\\d+)${NUL}`, 'g')
const EMPTY_STYLE_PATTERN = new RegExp(`${ESC}\\[(?:1|2|3|4|36)m${ESC}\\[0m`, 'g')
const ANSI_OSC_PATTERN = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g')
const ANSI_CSI_PATTERN = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, 'g')
const ANSI_TWO_BYTE_ESC_PATTERN = new RegExp(`${ESC}[@-Z\\\\-_]`, 'g')
const C1_CONTROL_PATTERN = new RegExp(`[${String.fromCharCode(0x80)}-${String.fromCharCode(0x9f)}]`, 'g')
const BIDI_OVERRIDE_PATTERN = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g
const C0_CONTROL_PATTERN = new RegExp(
  `[${String.fromCharCode(0x00)}-${String.fromCharCode(0x08)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  'g',
)

export const stripUnsafeTerminalControls = (text: string): string =>
  text
    .replace(ANSI_OSC_PATTERN, '')
    .replace(ANSI_CSI_PATTERN, '')
    .replace(ANSI_TWO_BYTE_ESC_PATTERN, '')
    .replace(C1_CONTROL_PATTERN, '')
    .replace(BIDI_OVERRIDE_PATTERN, '')
    .replace(C0_CONTROL_PATTERN, '')

const RESET = '\x1b[0m'
const BOLD = '\x1b[1m'
const DIM = '\x1b[2m'
const ITALIC = '\x1b[3m'
const UNDERLINE = '\x1b[4m'
const CYAN = '\x1b[36m'
const YELLOW = '\x1b[33m'
const GREEN = '\x1b[32m'
const RED = '\x1b[31m'

export const shouldUseTerminalColor = (
  options: { color?: boolean; isTTY?: boolean; env?: NodeJS.ProcessEnv } = {},
): boolean => {
  if (typeof options.color === 'boolean') return options.color
  const env = options.env ?? process.env
  if ((env.NO_COLOR ?? '').trim() !== '' || env.TERM === 'dumb') return false
  if ((env.FORCE_COLOR ?? '').trim() !== '' && env.FORCE_COLOR !== '0') return true
  return options.isTTY ?? Boolean(process.stdout.isTTY)
}

export const ansi = {
  bold: (text: string): string => `${BOLD}${text}${RESET}`,
  dim: (text: string): string => `${DIM}${text}${RESET}`,
  italic: (text: string): string => `${ITALIC}${text}${RESET}`,
  cyan: (text: string): string => `${CYAN}${text}${RESET}`,
  yellow: (text: string): string => `${YELLOW}${text}${RESET}`,
  green: (text: string): string => `${GREEN}${text}${RESET}`,
  red: (text: string): string => `${RED}${text}${RESET}`,
} as const

const styleInlineMarkdown = (line: string, baseStyle = ''): string => {
  // Tokenize inline code spans and Markdown links into inert NUL placeholders first
  // (input has already passed stripUnsafeTerminalControls so \x00 cannot appear)
  // so bold/italic spans wrapping inline code or links (e.g. `**Check \`f1\` sync:**`)
  // match cleanly across the entire line without leaving stray `**` markers.
  const codeTokens: string[] = []
  let tokenized = line.replace(/``([^`\n]+)``|`([^`\n]+)`/g, (_, dbl: string | undefined, sgl: string | undefined) => {
    const idx = codeTokens.length
    codeTokens.push(dbl ?? sgl ?? '')
    return `\x00C${idx}\x00`
  })

  const linkTokens: Array<{ label: string; url: string }> = []
  tokenized = tokenized.replace(/\[([^\]\n]+)\]\(([^)\s\n]+)\)/g, (_, label: string, url: string) => {
    const idx = linkTokens.length
    linkTokens.push({ label, url })
    return `\x00L${idx}\x00`
  })

  const restorePlaceholders = (text: string, resumeStyle: string): string =>
    text
      .replace(LINK_TOKEN_PATTERN, (_, rawIdx: string) => {
        const token = linkTokens[Number(rawIdx)]
        if (token === undefined) return ''
        const styledLabel = restorePlaceholders(token.label, `${resumeStyle}${UNDERLINE}`)
        return `${UNDERLINE}${styledLabel}${RESET}${resumeStyle} ${DIM}(${token.url})${RESET}${resumeStyle}`
      })
      .replace(CODE_TOKEN_PATTERN, (_, rawIdx: string) => {
        const code = codeTokens[Number(rawIdx)]
        if (code === undefined) return ''
        return `${CYAN}${code}${RESET}${resumeStyle}`
      })

  const styled = tokenized
    .replace(/\*\*\*((?:(?!\*\*\*).)+?)\*\*\*/g, (_, inner: string) => {
      const spanStyle = `${baseStyle}${BOLD}${ITALIC}`
      const content = restorePlaceholders(inner, spanStyle)
      return `${BOLD}${ITALIC}${content}${RESET}${baseStyle}`
    })
    .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, (_, inner: string) => {
      const spanStyle = `${baseStyle}${BOLD}`
      const content = restorePlaceholders(inner, spanStyle)
      return `${BOLD}${content}${RESET}${baseStyle}`
    })
    .replace(/(^|[^\w])__((?:(?!__).)+?)__(?=[^\w]|$)/g, (_, lead: string, inner: string) => {
      const spanStyle = `${baseStyle}${BOLD}`
      const content = restorePlaceholders(inner, spanStyle)
      return `${lead}${BOLD}${content}${RESET}${baseStyle}`
    })
    .replace(/(^|[\s([{-])\*([^\s*](?:[^*]*?[^\s*])?)\*(?=[.,;:!?)\]}\s]|$)/g, (_, lead: string, inner: string) => {
      const spanStyle = `${baseStyle}${ITALIC}`
      const content = restorePlaceholders(inner, spanStyle)
      return `${lead}${ITALIC}${content}${RESET}${baseStyle}`
    })

  return restorePlaceholders(styled, baseStyle).replace(EMPTY_STYLE_PATTERN, '')
}

export const renderInlineTerminalMarkdown = (
  text: string,
  options: { color?: boolean; isTTY?: boolean; env?: NodeJS.ProcessEnv } = {},
): string => {
  const sanitized = stripUnsafeTerminalControls(text)
  if (!shouldUseTerminalColor(options)) {
    return sanitized
  }
  return styleInlineMarkdown(sanitized)
}

export const renderTerminalMarkdown = (
  markdown: string,
  options: { color?: boolean; isTTY?: boolean; env?: NodeJS.ProcessEnv } = {},
): string => {
  const sanitized = stripUnsafeTerminalControls(markdown)
  if (!shouldUseTerminalColor(options)) {
    return sanitized
  }

  const lines = sanitized.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let inFence = false

  for (const rawLine of lines) {
    const fenceMatch = /^(\s*)```(.*)$/.exec(rawLine)
    if (fenceMatch !== null) {
      const indent = fenceMatch[1]
      const lang = fenceMatch[2].trim()
      if (!inFence) {
        inFence = true
        out.push(lang !== '' ? `${indent}${DIM}─── ${lang} ───${RESET}` : `${indent}${DIM}──────────${RESET}`)
      } else {
        inFence = false
        out.push(`${indent}${DIM}──────────${RESET}`)
      }
      continue
    }

    if (inFence) {
      out.push(`${CYAN}  ${rawLine}${RESET}`)
      continue
    }

    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(rawLine)) {
      out.push(`${DIM}${'─'.repeat(48)}${RESET}`)
      continue
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(rawLine)
    if (headingMatch !== null) {
      const level = headingMatch[1].length
      const headingStyle = level <= 2 ? `${BOLD}${CYAN}` : BOLD
      const text = styleInlineMarkdown(headingMatch[2].trim(), headingStyle)
      out.push(`${headingStyle}${text}${RESET}`)
      continue
    }

    const quoteMatch = /^(\s*)>\s?(.*)$/.exec(rawLine)
    if (quoteMatch !== null) {
      out.push(`${quoteMatch[1]}${DIM}│${RESET} ${styleInlineMarkdown(quoteMatch[2])}`)
      continue
    }

    const checkboxMatch = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(rawLine)
    if (checkboxMatch !== null) {
      const done = checkboxMatch[2].toLowerCase() === 'x'
      const mark = done ? `${GREEN}✓${RESET}` : `${DIM}☐${RESET}`
      out.push(`${checkboxMatch[1]}${mark} ${styleInlineMarkdown(checkboxMatch[3])}`)
      continue
    }

    const bulletMatch = /^(\s*)[-*+]\s+(.*)$/.exec(rawLine)
    if (bulletMatch !== null) {
      out.push(`${bulletMatch[1]}${DIM}•${RESET} ${styleInlineMarkdown(bulletMatch[2])}`)
      continue
    }

    const orderedMatch = /^(\s*)(\d+\.)\s+(.*)$/.exec(rawLine)
    if (orderedMatch !== null) {
      out.push(`${orderedMatch[1]}${YELLOW}${orderedMatch[2]}${RESET} ${styleInlineMarkdown(orderedMatch[3])}`)
      continue
    }

    out.push(styleInlineMarkdown(rawLine))
  }

  return out.join('\n')
}
