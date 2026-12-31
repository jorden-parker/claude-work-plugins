// Zero-dependency ANSI terminal Markdown renderer for interactive TTY output.
// Automatically disabled when stdout is not a TTY, when NO_COLOR is set, or
// when callers explicitly pass `color: false` so piped output and clipboard
// copies always remain pure raw Markdown.
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_OSC_PATTERN = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const ANSI_CSI_PATTERN = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, 'g');
const ANSI_TWO_BYTE_ESC_PATTERN = new RegExp(`${ESC}[@-Z\\\\-_]`, 'g');
const C1_CONTROL_PATTERN = new RegExp(`[${String.fromCharCode(0x80)}-${String.fromCharCode(0x9f)}]`, 'g');
const BIDI_OVERRIDE_PATTERN = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const C0_CONTROL_PATTERN = new RegExp(`[${String.fromCharCode(0x00)}-${String.fromCharCode(0x08)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`, 'g');
export const stripUnsafeTerminalControls = (text) => text
    .replace(ANSI_OSC_PATTERN, '')
    .replace(ANSI_CSI_PATTERN, '')
    .replace(ANSI_TWO_BYTE_ESC_PATTERN, '')
    .replace(C1_CONTROL_PATTERN, '')
    .replace(BIDI_OVERRIDE_PATTERN, '')
    .replace(C0_CONTROL_PATTERN, '');
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const ITALIC = '\x1b[3m';
const UNDERLINE = '\x1b[4m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
export const shouldUseTerminalColor = (options = {}) => {
    if (typeof options.color === 'boolean')
        return options.color;
    const env = options.env ?? process.env;
    if ((env.NO_COLOR ?? '').trim() !== '' || env.TERM === 'dumb')
        return false;
    if ((env.FORCE_COLOR ?? '').trim() !== '' && env.FORCE_COLOR !== '0')
        return true;
    return options.isTTY ?? Boolean(process.stdout.isTTY);
};
export const ansi = {
    bold: (text) => `${BOLD}${text}${RESET}`,
    dim: (text) => `${DIM}${text}${RESET}`,
    italic: (text) => `${ITALIC}${text}${RESET}`,
    cyan: (text) => `${CYAN}${text}${RESET}`,
    yellow: (text) => `${YELLOW}${text}${RESET}`,
    green: (text) => `${GREEN}${text}${RESET}`,
    red: (text) => `${RED}${text}${RESET}`,
};
const styleInlineMarkdown = (line) => {
    // Split around inline code spans so bold/italic/link rules never mangle code.
    const parts = line.split(/(`[^`\n]+`)/g);
    return parts
        .map((segment, index) => {
        if (index % 2 === 1 && segment.startsWith('`') && segment.endsWith('`')) {
            return `${CYAN}${segment.slice(1, -1)}${RESET}`;
        }
        return segment
            .replace(/\[([^\]\n]+)\]\(([^)\s\n]+)\)/g, (_, label, url) => {
            return `${UNDERLINE}${label}${RESET} ${DIM}(${url})${RESET}`;
        })
            .replace(/\*\*([^*\n]+)\*\*/g, (_, inner) => `${BOLD}${inner}${RESET}`)
            .replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[.,;:!?)\s]|$)/g, (_, lead, inner) => {
            return `${lead}${ITALIC}${inner}${RESET}`;
        });
    })
        .join('');
};
export const renderTerminalMarkdown = (markdown, options = {}) => {
    const sanitized = stripUnsafeTerminalControls(markdown);
    if (!shouldUseTerminalColor(options)) {
        return sanitized;
    }
    const lines = sanitized.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let inFence = false;
    for (const rawLine of lines) {
        const fenceMatch = /^(\s*)```(.*)$/.exec(rawLine);
        if (fenceMatch !== null) {
            const indent = fenceMatch[1];
            const lang = fenceMatch[2].trim();
            if (!inFence) {
                inFence = true;
                out.push(lang !== '' ? `${indent}${DIM}─── ${lang} ───${RESET}` : `${indent}${DIM}──────────${RESET}`);
            }
            else {
                inFence = false;
                out.push(`${indent}${DIM}──────────${RESET}`);
            }
            continue;
        }
        if (inFence) {
            out.push(`${CYAN}  ${rawLine}${RESET}`);
            continue;
        }
        if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(rawLine)) {
            out.push(`${DIM}${'─'.repeat(48)}${RESET}`);
            continue;
        }
        const headingMatch = /^(#{1,6})\s+(.*)$/.exec(rawLine);
        if (headingMatch !== null) {
            const level = headingMatch[1].length;
            const text = styleInlineMarkdown(headingMatch[2].trim());
            out.push(level <= 2 ? `${BOLD}${CYAN}${text}${RESET}` : `${BOLD}${text}${RESET}`);
            continue;
        }
        const quoteMatch = /^(\s*)>\s?(.*)$/.exec(rawLine);
        if (quoteMatch !== null) {
            out.push(`${quoteMatch[1]}${DIM}│${RESET} ${styleInlineMarkdown(quoteMatch[2])}`);
            continue;
        }
        const checkboxMatch = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(rawLine);
        if (checkboxMatch !== null) {
            const done = checkboxMatch[2].toLowerCase() === 'x';
            const mark = done ? `${GREEN}✓${RESET}` : `${DIM}☐${RESET}`;
            out.push(`${checkboxMatch[1]}${mark} ${styleInlineMarkdown(checkboxMatch[3])}`);
            continue;
        }
        const bulletMatch = /^(\s*)[-*+]\s+(.*)$/.exec(rawLine);
        if (bulletMatch !== null) {
            out.push(`${bulletMatch[1]}${DIM}•${RESET} ${styleInlineMarkdown(bulletMatch[2])}`);
            continue;
        }
        const orderedMatch = /^(\s*)(\d+\.)\s+(.*)$/.exec(rawLine);
        if (orderedMatch !== null) {
            out.push(`${orderedMatch[1]}${YELLOW}${orderedMatch[2]}${RESET} ${styleInlineMarkdown(orderedMatch[3])}`);
            continue;
        }
        out.push(styleInlineMarkdown(rawLine));
    }
    return out.join('\n');
};
