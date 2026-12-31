import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  renderInlineTerminalMarkdown,
  renderTerminalMarkdown,
  shouldUseTerminalColor,
  stripUnsafeTerminalControls,
} from '../scripts/terminal-markdown.mjs'

test('shouldUseTerminalColor respects explicit override, NO_COLOR, FORCE_COLOR, and TTY', () => {
  assert.equal(shouldUseTerminalColor({ color: true, env: { NO_COLOR: '1' } }), true)
  assert.equal(shouldUseTerminalColor({ color: false, isTTY: true, env: {} }), false)
  assert.equal(shouldUseTerminalColor({ isTTY: true, env: { NO_COLOR: '1' } }), false)
  assert.equal(shouldUseTerminalColor({ isTTY: true, env: { TERM: 'dumb' } }), false)
  assert.equal(shouldUseTerminalColor({ isTTY: false, env: { FORCE_COLOR: '1' } }), true)
  assert.equal(shouldUseTerminalColor({ isTTY: true, env: {} }), true)
  assert.equal(shouldUseTerminalColor({ isTTY: false, env: {} }), false)
})

test('renderTerminalMarkdown returns untouched raw text when color is off', () => {
  const sample = '# Heading\n\n- **Bold** item with `code` and [link](https://example.com)'
  assert.equal(renderTerminalMarkdown(sample, { color: false }), sample)
})

test('renderTerminalMarkdown styles headings, lists, checkboxes, inline code, links, and fenced blocks', () => {
  const sample = [
    '# Sync Report',
    '### Details',
    '- **Frame 1** calls `postMessage(**not-bold**)`',
    '- [x] Verified `src/bridge.ts:10`',
    '- [ ] Check *iframe* reload',
    '1. First step with [docs](https://example.com/docs)',
    '> Quoted note',
    '---',
    '```ts',
    'const x = 1',
    '```',
  ].join('\n')

  const rendered = renderTerminalMarkdown(sample, { color: true })
  // Contains ANSI styling and preserves inline code verbatim without bolding inside backticks
  assert.match(rendered, /\x1b\[1m\x1b\[36mSync Report\x1b\[0m/)
  assert.match(rendered, /\x1b\[1mDetails\x1b\[0m/)
  assert.match(rendered, /\x1b\[1mFrame 1\x1b\[0m/)
  assert.match(rendered, /\x1b\[36mpostMessage\(\*\*not-bold\*\*\)\x1b\[0m/)
  assert.match(rendered, /\x1b\[32m✓\x1b\[0m/)
  assert.match(rendered, /☐/)
  assert.match(rendered, /\x1b\[3miframe\x1b\[0m/)
  assert.match(rendered, /\x1b\[4mdocs\x1b\[0m/)
  assert.match(rendered, /│/)
  assert.match(rendered, /─── ts ───/)
  assert.match(rendered, /\x1b\[36m  const x = 1\x1b\[0m/)
})

test('stripUnsafeTerminalControls strips CSI, OSC, 2-byte ESC, C1, BiDi, and unsafe C0 while preserving newlines and tabs', () => {
  const esc = '\x1b'
  const bel = '\x07'
  const dirty = [
    `${esc}[31mred${esc}[0m`,
    `${esc}]0;spoofed-title${bel}`,
    `${esc}]8;;https://evil.example${esc}\\click${esc}]8;;${esc}\\`,
    `${esc}M`,
    '\u0080\u009b\u009f',
    'safe\u202eoverride\u200b\ufeff',
    'keep\nline\tindent\x00\x08\x0b\x0c\x1f\x7f',
  ].join(' ')

  const clean = stripUnsafeTerminalControls(dirty)
  assert.equal(clean, 'red  click   safeoverride keep\nline\tindent')
})

test('renderTerminalMarkdown strips CSI, OSC, and BiDi injection under both color: false and color: true', () => {
  const payload =
    'Heading \x1b[2J\x1b[31mFAKE\x1b[0m \x1b]0;spoof\x07 \u202ereversed\u202c\n- **Item** with `code`'

  const rawOut = renderTerminalMarkdown(payload, { color: false })
  assert.doesNotMatch(rawOut, /\x1b/)
  assert.doesNotMatch(rawOut, /\u202e|\u202c/)
  assert.equal(rawOut, 'Heading FAKE  reversed\n- **Item** with `code`')

  const colorOut = renderTerminalMarkdown(payload, { color: true })
  assert.doesNotMatch(colorOut, /\x1b\[2J/)
  assert.doesNotMatch(colorOut, /\x1b\]0;/)
  assert.doesNotMatch(colorOut, /\u202e|\u202c/)
  assert.match(colorOut, /\x1b\[1mItem\x1b\[0m/)
  assert.match(colorOut, /\x1b\[36mcode\x1b\[0m/)
})

test('renderTerminalMarkdown handles bold wrapping inline code, links, stars, triple-asterisks, and double-underscores with zero stray **', () => {
  const sample = [
    '- **Check `compare-views.tsx` sync:** `f1` and `f2` diverge',
    '- **`f1` vs `f2`:** dropdown options stay closed in `f2`',
    '- **Click [Continue](https://example.com/next) now**',
    '- **Math (2 * 3 = 6):** works inside bold',
    '- ***Critical:*** check __both frames__ while keeping foo_bar_baz untouched',
    '### **1. Sync bug in `bridge.ts`**',
  ].join('\n')

  const rendered = renderTerminalMarkdown(sample, { color: true })
  const plain = rendered.replace(/\x1b\[[0-9;]*m/g, '')
  assert.doesNotMatch(plain, /\*\*/)
  assert.doesNotMatch(plain, /__/)
  assert.match(plain, /Check compare-views\.tsx sync: f1 and f2 diverge/)
  assert.match(plain, /f1 vs f2: dropdown options stay closed in f2/)
  assert.match(plain, /Click Continue \(https:\/\/example\.com\/next\) now/)
  assert.match(plain, /Math \(2 \* 3 = 6\): works inside bold/)
  assert.match(plain, /Critical: check both frames while keeping foo_bar_baz untouched/)
  assert.match(rendered, /\x1b\[1mCheck \x1b\[36mcompare-views\.tsx\x1b\[0m\x1b\[1m sync:\x1b\[0m/)

  const inline = renderInlineTerminalMarkdown('Click **`Continue`** in `f1`', { color: true })
  assert.doesNotMatch(inline.replace(/\x1b\[[0-9;]*m/g, ''), /\*\*/)
  assert.match(inline, /\x1b\[36mContinue\x1b\[0m/)
})
