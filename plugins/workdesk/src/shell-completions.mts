import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export interface CompletionEntry {
  name: string
  purpose: string
}

export interface CompletionOption {
  name: string
  type: 'boolean' | 'string'
  purpose: string
  values?: readonly string[]
  takesFile?: boolean
  takesKind?: boolean
}

export interface BuildCompletionsInput {
  appName: string
  commandGuide: readonly CompletionEntry[]
  commandsTakingKind: readonly string[]
  commandsTakingFiles: readonly string[]
  shells: readonly string[]
  listOptions: readonly CompletionOption[]
  searchOptions: readonly CompletionOption[]
  archiveOptions: readonly CompletionOption[]
  tickOptions: readonly CompletionOption[]
}

const RC_START_MARKER = '# >>> workdesk completions >>>'
const RC_END_MARKER = '# <<< workdesk completions <<<'

export const quoteForShell = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`

const escapeZshDescription = (text: string): string => text.replaceAll('\\', '\\\\')

const CONCISE_COMMAND_PURPOSES: Record<string, string> = {
  open: 'start the web app and open it in the browser',
  serve: 'run the web app in this terminal',
  stop: 'stop the background web app',
  list: "list this project's documents (or --all / --for / --history)",
  kinds: 'print every kind of saved document',
  show: 'print a saved document (or --step / --next / --checks)',
  search: 'search saved documents by text, title, branch or repo',
  template: 'print the markdown layout template for a document kind',
  'plan-draft': 'allocate a private temporary plan draft file',
  save: 'validate and save a document from stdin or --from-draft',
  check: 'validate a saved document, number steps and copy images',
  tick: 'tick or untick top-level checklist steps in a document',
  'run-check': 'run a check command and record a sanitized receipt',
  assign: 'assign a saved document to an epic or tool (or none)',
  archive: 'archive or restore a saved document',
  'mark-verified': 'mark a checked plan as verified (or --clear)',
  'build-lessons': 'show or record build escalation and review lessons',
  'build-packet': 'prepare bounded review evidence from a plan and Git',
  'stuck-packet': 'prepare a bounded diagnostic packet for a stuck step',
  browser: 'verify/drive a loopback or allowed web app, or manage allowed URLs',
  park: 'capture or list tangent thoughts in the Parking Lot',
  trim: 'trim unused Claude Code tools and MCP prefixes',
  'graph-probe': 'run a read-only probe for auth, cache, Figma, and hooks',
  probe: 'run a read-only probe for auth, cache, Figma, and hooks',
  run: 'execute a saved plan through Stage 2 Build Graph',
  plan: 'draft and verify a plan through Stage 1 Plan Graph',
  start: 'classify work or a Shortcut ticket and pick the cheapest right path',
  shortcut: 'strictly read-only Shortcut CLI (`short`) lookup (show, mine, search, epic, status)',
  ask: 'ask a read-only question about a saved doc, Shortcut ticket, or codebase',
  prompt: 'translate a rough goal into a sharp prompt and Workdesk command',
  inspect: 'test or diagnose a web app with a 2-tool Haiku browser driver',
  'collect-day': 'collect goals, docs, parked items and git activity for a day',
  'digest-days': 'digest saved day records by goal with weekday gaps',
  spend: 'estimate Claude session spend and cache hit rate',
  raw: 'list raw documents in epic and tool raw folders',
  tidy: 'bring saved documents up to date with their layouts',
  organise: 'list or move misplaced documents (apply, undo, set, asked)',
  names: 'list or replace person names across saved documents',
  install: 'install the workdesk command, shell completions and Claude settings',
  update: 'update Workdesk to the newest version and refresh completions',
  uninstall: 'remove the workdesk command, completions and Claude settings',
  completions: 'print shell completion script for fish, zsh or bash',
  version: 'print the Workdesk version',
  help: 'print all Workdesk commands and usage',
}

export const TOP_LEVEL_NAMESPACES: readonly CompletionEntry[] = [
  { name: 'ai', purpose: 'AI workflows (prompt, ask, inspect, start, plan, run, shortcut, spend, trim, probe)' },
  { name: 'doc', purpose: 'saved documents (list, show, search, park, archive, assign, organise, tidy)' },
  { name: 'browser', purpose: 'verify/drive a web app in Chromium, or manage allowed URLs' },
  { name: 'app', purpose: 'web app & CLI lifecycle (open, stop, update, install, uninstall, version)' },
  { name: 'dev', purpose: 'internal skill & hook helpers (save, check, tick, run-check, build-packet)' },
  { name: 'help', purpose: 'print grouped Workdesk commands and usage' },
]

export const NAMESPACE_SUBCOMMANDS: Record<'ai' | 'doc' | 'app' | 'dev', readonly string[]> = {
  ai: ['prompt', 'ask', 'inspect', 'start', 'plan', 'run', 'shortcut', 'spend', 'trim', 'probe'],
  doc: ['list', 'show', 'search', 'park', 'archive', 'assign', 'organise', 'tidy', 'raw', 'names'],
  app: ['open', 'serve', 'stop', 'install', 'update', 'uninstall', 'completions', 'version'],
  dev: [
    'save',
    'check',
    'tick',
    'template',
    'kinds',
    'plan-draft',
    'run-check',
    'mark-verified',
    'build-lessons',
    'build-packet',
    'stuck-packet',
    'collect-day',
    'digest-days',
  ],
}

const conciseCommandEntry = (entry: CompletionEntry): CompletionEntry => ({
  name: entry.name,
  purpose: CONCISE_COMMAND_PURPOSES[entry.name] ?? entry.purpose,
})

const ORGANISE_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'apply', purpose: 'move misplaced documents after a backup' },
  { name: 'undo', purpose: 'put back what the last clean-up moved' },
  { name: 'set', purpose: 'say which home or kind files belong to' },
  { name: 'asked', purpose: 'remember not to ask about an epic or tool for a repository' },
]

const TRIM_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'status', purpose: 'show live tool snapshot and trim status' },
  { name: 'apply', purpose: 'enable strict allowlist mode (core coding tools + allowed only)' },
  { name: 'allow', purpose: 'allow tool names or mcp__<server> prefixes' },
  { name: 'off', purpose: 'disable specific tools or an mcp__<server> prefix' },
  { name: 'on', purpose: 're-enable specific trimmed tools or an mcp__<server> prefix' },
  { name: 'reset', purpose: 'reset trim rules so all Claude Code tools are enabled' },
]

const TRIM_OPTIONS: readonly CompletionOption[] = [
  { name: 'web', type: 'boolean', purpose: 'include WebFetch and WebSearch with trim apply' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print trim usage' },
]

const BROWSER_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'verify', purpose: 'run automated page checks, assertions, contrast/a11y, and screenshots' },
  { name: 'allow', purpose: 'show or manage persistent allowed non-loopback URLs' },
  { name: 'start', purpose: 'start an interactive headless or headed browser session' },
  { name: 'open', purpose: 'navigate the active browser session to a loopback or allowed URL' },
  { name: 'back', purpose: 'navigate back in browser history' },
  { name: 'forward', purpose: 'navigate forward in browser history' },
  { name: 'reload', purpose: 'reload the current page' },
  { name: 'tabs', purpose: 'list open browser tabs' },
  { name: 'tab', purpose: 'switch, open, or close a browser tab (tN, new, close)' },
  { name: 'frames', purpose: 'list frames and iframes in the active page' },
  { name: 'frame', purpose: 'switch default frame target (main, parent, fN, or selector)' },
  { name: 'snapshot', purpose: 'print a compact accessibility tree snapshot with element refs' },
  { name: 'text', purpose: 'read visible text from the page, iframe, or a target element' },
  { name: 'click', purpose: 'click a target ref or selector' },
  { name: 'fill', purpose: 'fill text into an input' },
  { name: 'select', purpose: 'select an option by value or label' },
  { name: 'check', purpose: 'check a checkbox, radio, or toggle' },
  { name: 'uncheck', purpose: 'uncheck a checkbox or toggle' },
  { name: 'press', purpose: 'press a key with optional modifiers' },
  { name: 'hover', purpose: 'hover over a target ref or selector' },
  { name: 'drag', purpose: 'drag an element to another element or by --dx/--dy pixels' },
  { name: 'focus', purpose: 'focus a target ref or selector' },
  { name: 'blur', purpose: 'blur a target or the active element' },
  { name: 'mouse', purpose: 'low-level mouse move, click, down, up, or wheel' },
  { name: 'upload', purpose: 'attach local file(s) to a file input' },
  { name: 'dialog', purpose: 'configure how the next alert/confirm/prompt dialog is handled' },
  { name: 'scroll', purpose: 'scroll up, down, left, right, or into-view <target>' },
  { name: 'viewport', purpose: 'resize the viewport to WxH' },
  { name: 'theme', purpose: 'switch emulated color scheme (light or dark)' },
  { name: 'wait', purpose: 'wait for text, selector, hidden element, network idle, or ms' },
  { name: 'style', purpose: 'read computed CSS properties of a target' },
  { name: 'logs', purpose: 'show console, page, network and blocked-request logs' },
  { name: 'screenshot', purpose: 'save a private PNG screenshot and optional diff' },
  { name: 'export-check', purpose: 'export recorded actions as a replayable verify JSON spec' },
  { name: 'status', purpose: 'show active browser session status and allowed origins' },
  { name: 'stop', purpose: 'stop the active browser session (or --all)' },
  { name: 'help', purpose: 'print browser command usage' },
]

const BROWSER_ALLOW_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'list', purpose: 'show saved and env-configured allowed URLs' },
  { name: 'add', purpose: 'add allowed origin, path prefix, or *.subdomain URL(s)' },
  { name: 'remove', purpose: 'remove saved allowed URL(s)' },
  { name: 'clear', purpose: 'remove all saved allowed URLs' },
]

const BROWSER_ALLOW_OPTIONS: readonly CompletionOption[] = [
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'plain', type: 'boolean', purpose: 'print one saved URL per line (with list)' },
  { name: 'help', type: 'boolean', purpose: 'print browser allow usage' },
]

const BROWSER_VERIFY_OPTIONS: readonly CompletionOption[] = [
  { name: 'spec', type: 'string', purpose: 'load declarative JSON verify spec (or - for stdin)', takesFile: true },
  { name: 'viewport', type: 'string', purpose: 'viewport size WxH (default 1280x800)' },
  { name: 'theme', type: 'string', purpose: 'emulated theme (light or dark)', values: ['light', 'dark'] },
  { name: 'allow-origin', type: 'string', purpose: 'allow an extra loopback origin (repeatable)' },
  { name: 'wait-text', type: 'string', purpose: 'wait until visible text appears' },
  { name: 'wait-selector', type: 'string', purpose: 'wait until CSS selector matches' },
  { name: 'assert-visible', type: 'string', purpose: 'assert target is visible (repeatable)' },
  { name: 'assert-hidden', type: 'string', purpose: 'assert target is hidden (repeatable)' },
  { name: 'assert-text', type: 'string', purpose: 'assert text is present (repeatable)' },
  { name: 'check-contrast', type: 'boolean', purpose: 'check WCAG contrast (4.5:1 normal, 3:1 large)' },
  { name: 'strict-a11y', type: 'boolean', purpose: 'fail on unlabeled controls or duplicate IDs' },
  { name: 'allow-http-errors', type: 'boolean', purpose: 'do not fail on HTTP 4xx/5xx responses' },
  { name: 'ignore-overflow', type: 'boolean', purpose: 'do not fail on horizontal overflow' },
  { name: 'screenshot', type: 'boolean', purpose: 'save a private 0600 PNG screenshot' },
  { name: 'full-page', type: 'boolean', purpose: 'capture beyond the viewport' },
  { name: 'name', type: 'string', purpose: 'optional screenshot filename stem' },
  { name: 'before', type: 'string', purpose: 'compare against a baseline PNG', takesFile: true },
  { name: 'expect-change', type: 'boolean', purpose: 'fail if pixel diff is 0.0%' },
  { name: 'timeout', type: 'string', purpose: 'per-command CDP timeout in ms (1000..60000)' },
]

const BROWSER_START_OPTIONS: readonly CompletionOption[] = [
  { name: 'headed', type: 'boolean', purpose: 'open a visible Chromium window' },
  { name: 'headless', type: 'boolean', purpose: 'run Chromium headless without a visible window' },
  { name: 'allow-origin', type: 'string', purpose: 'allow an extra loopback origin (repeatable)' },
  { name: 'idle-seconds', type: 'string', purpose: 'idle auto-stop timeout in seconds (30..600)' },
  { name: 'viewport', type: 'string', purpose: 'viewport size WxH (default 1280x800)' },
  { name: 'theme', type: 'string', purpose: 'emulated theme (light or dark)', values: ['light', 'dark'] },
]

const BROWSER_SESSION_OPTION: CompletionOption = {
  name: 'session',
  type: 'string',
  purpose: 'target a specific browser session id',
}

const BROWSER_SUBCOMMAND_OPTIONS: Record<string, readonly CompletionOption[]> = {
  verify: BROWSER_VERIFY_OPTIONS,
  allow: BROWSER_ALLOW_OPTIONS,
  start: BROWSER_START_OPTIONS,
  open: [BROWSER_SESSION_OPTION],
  back: [BROWSER_SESSION_OPTION],
  forward: [BROWSER_SESSION_OPTION],
  reload: [BROWSER_SESSION_OPTION],
  tabs: [BROWSER_SESSION_OPTION],
  tab: [BROWSER_SESSION_OPTION],
  text: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  check: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  uncheck: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  dialog: [BROWSER_SESSION_OPTION],
  snapshot: [BROWSER_SESSION_OPTION, { name: 'root', type: 'string', purpose: 'scope snapshot to a root target' }],
  click: [
    BROWSER_SESSION_OPTION,
    { name: 'double', type: 'boolean', purpose: 'double-click the target' },
    { name: 'button', type: 'string', purpose: 'mouse button', values: ['left', 'right', 'middle'] },
    { name: 'modifier', type: 'string', purpose: 'keyboard modifier', values: ['alt', 'ctrl', 'meta', 'shift'] },
    { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' },
  ],
  fill: [
    BROWSER_SESSION_OPTION,
    { name: 'no-clear', type: 'boolean', purpose: 'append without clearing existing value' },
    { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' },
  ],
  select: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  press: [
    BROWSER_SESSION_OPTION,
    { name: 'modifier', type: 'string', purpose: 'keyboard modifier', values: ['alt', 'ctrl', 'meta', 'shift'] },
    { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' },
  ],
  hover: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  drag: [
    BROWSER_SESSION_OPTION,
    { name: 'dx', type: 'string', purpose: 'horizontal drag offset in pixels' },
    { name: 'dy', type: 'string', purpose: 'vertical drag offset in pixels' },
    { name: 'steps', type: 'string', purpose: 'intermediate pointer move steps (1..60)' },
    { name: 'frame', type: 'string', purpose: 'source iframe alias or selector' },
    { name: 'target-frame', type: 'string', purpose: 'destination iframe alias or selector' },
  ],
  focus: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  blur: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  mouse: [
    BROWSER_SESSION_OPTION,
    { name: 'button', type: 'string', purpose: 'mouse button', values: ['left', 'right', 'middle'] },
    { name: 'double', type: 'boolean', purpose: 'double-click (with mouse click)' },
    { name: 'modifier', type: 'string', purpose: 'keyboard modifier', values: ['alt', 'ctrl', 'meta', 'shift'] },
    { name: 'x', type: 'string', purpose: 'X coordinate (for down, up, or wheel)' },
    { name: 'y', type: 'string', purpose: 'Y coordinate (for down, up, or wheel)' },
    { name: 'frame', type: 'string', purpose: 'iframe for relative coordinates' },
  ],
  upload: [BROWSER_SESSION_OPTION, { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' }],
  scroll: [
    BROWSER_SESSION_OPTION,
    { name: 'target', type: 'string', purpose: 'scroll a specific container target' },
    { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' },
  ],
  viewport: [BROWSER_SESSION_OPTION],
  theme: [BROWSER_SESSION_OPTION],
  wait: [
    BROWSER_SESSION_OPTION,
    { name: 'text', type: 'string', purpose: 'wait until text appears' },
    { name: 'selector', type: 'string', purpose: 'wait until CSS selector matches' },
    { name: 'hidden', type: 'string', purpose: 'wait until CSS selector disappears' },
    { name: 'network-idle', type: 'boolean', purpose: 'wait until no requests are in flight' },
    { name: 'ms', type: 'string', purpose: 'wait a fixed number of milliseconds (0..10000)' },
  ],
  style: [
    BROWSER_SESSION_OPTION,
    { name: 'pseudo', type: 'string', purpose: 'pseudo-element (e.g. ::before, ::after)' },
    { name: 'frame', type: 'string', purpose: 'target iframe alias or selector' },
  ],
  logs: [BROWSER_SESSION_OPTION, { name: 'all', type: 'boolean', purpose: 'show up to 50 recent entries per log type' }],
  screenshot: [
    BROWSER_SESSION_OPTION,
    { name: 'full-page', type: 'boolean', purpose: 'capture beyond the viewport' },
    { name: 'ref', type: 'string', purpose: 'clip screenshot to a target ref or selector' },
    { name: 'name', type: 'string', purpose: 'optional screenshot filename stem' },
    { name: 'before', type: 'string', purpose: 'compare against a baseline PNG', takesFile: true },
    { name: 'expect-change', type: 'boolean', purpose: 'fail if pixel diff is 0.0%' },
  ],
  'export-check': [BROWSER_SESSION_OPTION],
  status: [BROWSER_SESSION_OPTION],
  stop: [BROWSER_SESSION_OPTION, { name: 'all', type: 'boolean', purpose: 'stop all running browser sessions' }],
}

const SHOW_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'step', type: 'string', purpose: 'focus on step N and its dependencies' },
  { name: 'next', type: 'boolean', purpose: 'focus on the first unticked step' },
  { name: 'checks', type: 'boolean', purpose: 'print plan progress, revision, and required checks' },
]

const SAVE_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'replaces', type: 'string', purpose: 'save in place of an earlier document id' },
  { name: 'keep-checkout', type: 'boolean', purpose: 'keep the branch, commit, and folder of the replaced document' },
  { name: 'for', type: 'string', purpose: 'assign to an epic or tool (or none)' },
  { name: 'in', type: 'string', purpose: 'save for the repository in this folder', takesFile: true },
  { name: 'raw-folder', type: 'string', purpose: 'keep the raw document in this raw folder' },
  { name: 'from-draft', type: 'string', purpose: 'save from an allocated private plan draft file', takesFile: true },
  { name: 'no-open', type: 'boolean', purpose: 'save without opening the web app' },
]

const CHECK_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'no-open', type: 'boolean', purpose: 'check without opening the web app' },
]

const PLAN_DRAFT_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'in', type: 'string', purpose: 'absolute checkout path for the plan draft', takesFile: true },
]

const RUN_CHECK_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'step', type: 'string', purpose: 'associate receipt with a 1-based step number' },
  { name: 'red', type: 'boolean', purpose: 'record a failing test-first (red) check' },
  { name: 'command', type: 'string', purpose: 'explicit command label for receipt matching' },
]

const MARK_VERIFIED_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'clear', type: 'boolean', purpose: 'clear an existing verification mark' },
  { name: 'revision', type: 'string', purpose: 'ensure the reviewed plan revision is unchanged' },
]

const BUILD_LESSONS_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'record', purpose: 'record an escalation or review lesson from stdin JSON' },
]

const BUILD_LESSONS_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'files', type: 'string', purpose: 'comma-separated file paths to filter relevant lessons' },
]

const BUILD_PACKET_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'revision', type: 'string', purpose: 'plan revision token to bind the review packet' },
  { name: 'baseline', type: 'string', purpose: 'full Git baseline commit hash' },
  { name: 'from-ledger', type: 'boolean', purpose: 'read check results from the private run-check ledger' },
  { name: 'fingerprint', type: 'boolean', purpose: 'print the review state fingerprint without writing a packet' },
]

const STUCK_PACKET_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'step', type: 'string', purpose: 'build diagnostic packet for a stuck step number' },
  { name: 'review', type: 'boolean', purpose: 'build diagnostic packet for a failing review' },
  { name: 'baseline', type: 'string', purpose: 'Git baseline commit hash' },
  { name: 'from-ledger', type: 'boolean', purpose: 'include failing receipts from the run-check ledger' },
  { name: 'command', type: 'string', purpose: 'failing command text' },
  { name: 'exit-code', type: 'string', purpose: 'exit code of the failing command' },
  { name: 'log', type: 'string', purpose: 'path to a failing command log file', takesFile: true },
  { name: 'finding', type: 'string', purpose: 'verifier finding summary' },
]

const PARK_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'list', type: 'boolean', purpose: 'list parked items' },
  { name: 'all', type: 'boolean', purpose: 'list parked items across all projects' },
  { name: 'project', type: 'string', purpose: 'park under a specific project name' },
  { name: 'no-project', type: 'boolean', purpose: 'park without attaching a project' },
]

const LOCAL_LM_STUDIO_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'local', type: 'boolean', purpose: 'run against a local LM Studio model (auto-detects loaded model)' },
  { name: 'lm-studio', type: 'boolean', purpose: 'run against a local LM Studio model' },
  { name: 'lm-studio-model', type: 'string', purpose: 'explicit LM Studio model ID' },
  { name: 'lm-studio-url', type: 'string', purpose: 'LM Studio server URL (default http://localhost:1234)' },
  { name: 'local-harness', type: 'string', purpose: 'local harness: direct (default, lean) or claude', values: ['direct', 'claude'] },
]

const RUN_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'resume', type: 'boolean', purpose: 'resume the latest paused/running checkpoint' },
  { name: 'run-id', type: 'string', purpose: 'resume a specific run checkpoint ID' },
  { name: 'strict-tdd', type: 'boolean', purpose: 'force Opus 5.5 for TEST_AUTHOR on Test: steps' },
  { name: 'figma', type: 'boolean', purpose: 'pre-fetch Figma design context via Haiku' },
  { name: 'full-verify', type: 'boolean', purpose: 'start VERIFIER directly in deep mode' },
  { name: 'approve-opus', type: 'boolean', purpose: 'prompt before running OPUS_RESCUE' },
  { name: 'no-approve-opus', type: 'boolean', purpose: 'allow OPUS_RESCUE without prompting' },
  { name: 'max-budget', type: 'string', purpose: 'max run USD budget before pausing' },
  { name: 'max-supersteps', type: 'string', purpose: 'max graph supersteps before pausing' },
  { name: 'with-lsp', type: 'boolean', purpose: 'keep LSP enabled on editor nodes' },
  { name: 'yes', type: 'boolean', purpose: 'accept defaults without TTY prompt' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print run usage' },
]

const SHORTCUT_SUBCOMMANDS: readonly CompletionEntry[] = [
  { name: 'show', purpose: 'fetch a bounded, PII-redacted Shortcut story brief' },
  { name: 'mine', purpose: 'list your active Shortcut stories (owner:%self%)' },
  { name: 'search', purpose: 'search Shortcut stories using read-only query terms' },
  { name: 'epic', purpose: 'fetch a bounded Shortcut epic and its active stories' },
  { name: 'status', purpose: 'check whether `short` is installed and configured (secret-free)' },
]

const SHORTCUT_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'limit', type: 'string', purpose: 'max results for mine/search (1..25)' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print shortcut usage' },
]

const PLAN_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'in', type: 'string', purpose: 'repository checkout path', takesFile: true },
  { name: 'ticket', type: 'string', purpose: 'hydrate a Shortcut story/epic at $0 (omit id to pick)' },
  { name: 'ticket-search', type: 'string', purpose: 'run conditional Haiku SHORTCUT_SCOUT to search Shortcut' },
  { name: 'fast', type: 'boolean', purpose: 'use Haiku 5.5 PLAN_DRAFTER (~$0.015) for tiny clear tasks' },
  { name: 'run', type: 'boolean', purpose: 'launch Stage 2 Build Graph immediately after approval' },
  { name: 'replaces', type: 'string', purpose: 'earlier plan id this plan replaces' },
  { name: 'for', type: 'string', purpose: 'epic or tool owner (#epic:<id> or #tool:<id>)' },
  { name: 'strict-plan', type: 'boolean', purpose: 'force Sonnet skeptic and allow 2 cycles' },
  { name: 'max-budget', type: 'string', purpose: 'max run USD cap before pausing' },
  { name: 'resume', type: 'string', purpose: 'resume a paused Stage 1 checkpoint' },
  { name: 'yes', type: 'boolean', purpose: 'auto-approve and save at approval gate' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print plan usage' },
]

const START_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'ticket', type: 'string', purpose: 'hydrate a Shortcut story/epic at $0 (omit id to pick)' },
  { name: 'no-exec', type: 'boolean', purpose: 'print the confirmed command without launching it' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'dry-run', type: 'boolean', purpose: 'classify without prompting for confirmation' },
  { name: 'help', type: 'boolean', purpose: 'print start usage' },
]

const ASK_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'opus', type: 'boolean', purpose: 'use Opus 5.5 instead of Haiku 5.5' },
  { name: 'sonnet', type: 'boolean', purpose: 'use Sonnet 5.5 instead of Haiku 5.5' },
  { name: 'model', type: 'string', purpose: 'override the exact model ID' },
  { name: 'ticket', type: 'string', purpose: 'hydrate a Shortcut story/epic at $0 (omit id to pick)' },
  { name: 'no-doc', type: 'boolean', purpose: 'skip interactive document picker' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print ask usage' },
]

const PROMPT_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'opus', type: 'boolean', purpose: 'use Opus 5.5 instead of Haiku 5.5' },
  { name: 'sonnet', type: 'boolean', purpose: 'use Sonnet 5.5 instead of Haiku 5.5' },
  { name: 'model', type: 'string', purpose: 'override the exact model ID' },
  { name: 'ticket', type: 'string', purpose: 'hydrate a Shortcut story/epic at $0 (omit id to pick)' },
  { name: 'no-doc', type: 'boolean', purpose: 'skip interactive document picker' },
  { name: 'no-scan', type: 'boolean', purpose: 'skip read-only repo discovery (0 tools, ~$0.0005)' },
  { name: 'copy', type: 'boolean', purpose: 'copy the enhanced prompt to clipboard' },
  { name: 'copy-cmd', type: 'boolean', purpose: 'copy the recommended command to clipboard' },
  { name: 'dry-run', type: 'boolean', purpose: 'print result without interactive action bar' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print prompt usage' },
]

const INSPECT_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'headed', type: 'boolean', purpose: 'open a visible Chromium window (default)' },
  { name: 'headless', type: 'boolean', purpose: 'run Chromium headless without a visible window' },
  { name: 'allow-origin', type: 'string', purpose: 'extra allowed origin (repeatable)' },
  { name: 'viewport', type: 'string', purpose: 'browser viewport size WxH (default 1280x800)' },
  { name: 'theme', type: 'string', purpose: 'color scheme preference (light or dark)', values: ['light', 'dark'] },
  { name: 'max-turns', type: 'string', purpose: 'driver turn cap in 1..120 (default 50)' },
  { name: 'full', type: 'boolean', purpose: 'multi-pass whole-app sweep (scout + fresh per-flow workers)' },
  { name: 'max-flows', type: 'string', purpose: 'max flows in --full sweep, 1..12 (default 6)' },
  { name: 'sonnet', type: 'boolean', purpose: 'use Sonnet 5.5 for the browser driver (default)' },
  { name: 'haiku', type: 'boolean', purpose: 'use cheaper Haiku 5.5 for the browser driver' },
  { name: 'model', type: 'string', purpose: 'explicit driver model override' },
  { name: 'trace', type: 'boolean', purpose: 'run read-only Haiku code trace for root causes' },
  { name: 'opus-trace', type: 'boolean', purpose: 'run read-only Opus 5.5 code trace for root causes' },
  { name: 'no-context', type: 'boolean', purpose: 'skip pre-flight repo context brief before opening browser' },
  { name: 'yes', type: 'boolean', purpose: 'auto-run pre-flight test plan without interactive confirmation' },
  { name: 'save-spec', type: 'string', purpose: 'save exported export-check JSON spec to file', takesFile: true },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
  { name: 'help', type: 'boolean', purpose: 'print inspect usage' },
]

const PROBE_OPTIONS_GUIDE: readonly CompletionOption[] = [
  ...LOCAL_LM_STUDIO_OPTIONS_GUIDE,
  { name: 'skip-figma', type: 'boolean', purpose: 'skip the Figma MCP isolation check' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
]

const SPEND_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'days', type: 'string', purpose: 'number of days to include (default 7)' },
  { name: 'project', type: 'string', purpose: 'filter to one project name or path' },
  { name: 'top', type: 'boolean', purpose: 'show highest-cost sessions and cache tips' },
  { name: 'audit', type: 'boolean', purpose: 'show detailed model and cache breakdown' },
  { name: 'current', type: 'boolean', purpose: 'estimate spend for the current session' },
  { name: 'json', type: 'boolean', purpose: 'print machine-readable JSON output' },
]

const DIGEST_DAYS_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'since', type: 'string', purpose: 'start date YYYY-MM-DD' },
  { name: 'until', type: 'string', purpose: 'end date YYYY-MM-DD' },
]

const RAW_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'all', type: 'boolean', purpose: 'show all raw files including already saved ones' },
]

const ORGANISE_OPTIONS_GUIDE: readonly CompletionOption[] = [
  { name: 'full', type: 'boolean', purpose: 'show every file, including those already in place' },
  { name: 'revision', type: 'string', purpose: 'revision token required for organise apply' },
  { name: 'certain', type: 'boolean', purpose: 'move only certain items during apply' },
  { name: 'kind', type: 'string', purpose: 'set document kind during organise set', takesKind: true },
  { name: 'raw', type: 'boolean', purpose: 'mark file as a raw document during organise set' },
]

const fishConditionAt = (position: number, commandNames: readonly string[] = []): string =>
  quoteForShell(
    commandNames.length === 0
      ? `test (count (commandline -opc)) -eq ${position}`
      : `__workdesk_at ${position} ${commandNames.join(' ')}`,
  )

const fishSubcommandCondition = (commandName: string, subcommand: string, position?: number): string =>
  quoteForShell(
    `set -l t (__workdesk_tokens); test (count $t) ${position !== undefined ? `-eq ${position}` : '-ge 3'}; and test "$t[2]" = ${commandName}; and test "$t[3]" = ${subcommand}`,
  )

const fishOptionLines = (appName: string, condition: string, options: readonly CompletionOption[]): string[] =>
  options.map(option => {
    const valuePart = option.takesKind
      ? ` -x -a '(${appName} kinds 2>/dev/null)'`
      : option.values !== undefined
        ? ` -x -a ${quoteForShell(option.values.join(' '))}`
        : option.takesFile
          ? ' -r -F'
          : option.type === 'string'
            ? ' -x'
            : ''
    return `complete -c ${appName} -n ${condition} -l ${option.name}${valuePart} -d ${quoteForShell(option.purpose)}`
  })

const flagsOf = (options: readonly CompletionOption[]): string =>
  options.map(option => `--${option.name}`).join(' ')

const zshOptionArray = (varName: string, options: readonly CompletionOption[]): string =>
  `local -a ${varName}\n${varName}=(\n${options
    .map(option => `  ${quoteForShell(`--${option.name}:${escapeZshDescription(option.purpose)}`)}`)
    .join('\n')}\n)`

const zshEntryArray = (varName: string, entries: readonly CompletionEntry[]): string =>
  `local -a ${varName}\n${varName}=(\n${entries
    .map(entry => `  ${quoteForShell(`${entry.name}:${escapeZshDescription(entry.purpose)}`)}`)
    .join('\n')}\n)`

export const buildCompletionsByShell = ({
  appName,
  commandGuide,
  commandsTakingKind,
  commandsTakingFiles,
  shells,
  listOptions,
  searchOptions,
  archiveOptions,
  tickOptions,
}: BuildCompletionsInput): Record<'fish' | 'zsh' | 'bash', string> => {
  const commandOptionMap: Record<string, readonly CompletionOption[]> = {
    list: listOptions,
    show: SHOW_OPTIONS_GUIDE,
    search: searchOptions,
    save: SAVE_OPTIONS_GUIDE,
    check: CHECK_OPTIONS_GUIDE,
    tick: tickOptions,
    'run-check': RUN_CHECK_OPTIONS_GUIDE,
    archive: archiveOptions,
    'mark-verified': MARK_VERIFIED_OPTIONS_GUIDE,
    'build-lessons': BUILD_LESSONS_OPTIONS_GUIDE,
    'build-packet': BUILD_PACKET_OPTIONS_GUIDE,
    'stuck-packet': STUCK_PACKET_OPTIONS_GUIDE,
    'plan-draft': PLAN_DRAFT_OPTIONS_GUIDE,
    park: PARK_OPTIONS_GUIDE,
    run: RUN_OPTIONS_GUIDE,
    plan: PLAN_OPTIONS_GUIDE,
    start: START_OPTIONS_GUIDE,
    shortcut: SHORTCUT_OPTIONS_GUIDE,
    ask: ASK_OPTIONS_GUIDE,
    prompt: PROMPT_OPTIONS_GUIDE,
    inspect: INSPECT_OPTIONS_GUIDE,
    probe: PROBE_OPTIONS_GUIDE,
    'graph-probe': PROBE_OPTIONS_GUIDE,
    trim: TRIM_OPTIONS,
    spend: SPEND_OPTIONS_GUIDE,
    'digest-days': DIGEST_DAYS_OPTIONS_GUIDE,
    raw: RAW_OPTIONS_GUIDE,
    organise: ORGANISE_OPTIONS_GUIDE,
  }

  const conciseByName = new Map(commandGuide.map(conciseCommandEntry).map(entry => [entry.name, entry]))
  const namespaceEntries = (ns: 'ai' | 'doc' | 'app' | 'dev'): CompletionEntry[] =>
    NAMESPACE_SUBCOMMANDS[ns].map(name => ({
      name,
      purpose:
        CONCISE_COMMAND_PURPOSES[name] ??
        conciseByName.get(name === 'probe' ? 'graph-probe' : name)?.purpose ??
        name,
    }))

  const fishLines: string[] = [
    `function __${appName}_tokens`,
    '  set -l t (commandline -opc)',
    '  if test (count $t) -ge 3; and contains -- $t[2] ai doc app dev',
    '    printf "%s\\n" $t[1] $t[3..-1]',
    '    return',
    '  end',
    '  printf "%s\\n" $t',
    'end',
    `function __${appName}_is_ns`,
    '  set -l t (commandline -opc)',
    '  test (count $t) -eq 2; and test "$t[2]" = "$argv[1]"',
    'end',
    `function __${appName}_at`,
    `  set -l t (__${appName}_tokens)`,
    '  test (count $t) -eq $argv[1]; and contains -- $t[2] $argv[2..-1]',
    'end',
    `function __${appName}_cmd`,
    `  set -l t (__${appName}_tokens)`,
    '  test (count $t) -ge 2; and contains -- $t[2] $argv',
    'end',
    `complete -c ${appName} -f`,
    ...TOP_LEVEL_NAMESPACES.map(
      ({ name, purpose }) => `complete -c ${appName} -n ${fishConditionAt(1)} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    ...(['ai', 'doc', 'app', 'dev'] as const).flatMap(ns =>
      namespaceEntries(ns).map(
        ({ name, purpose }) =>
          `complete -c ${appName} -n ${quoteForShell(`__${appName}_is_ns ${ns}`)} -a ${name} -d ${quoteForShell(purpose)}`,
      ),
    ),
    `complete -c ${appName} -n ${fishConditionAt(2, commandsTakingKind)} -a '(${appName} kinds 2>/dev/null)'`,
    ...Object.entries(commandOptionMap).flatMap(([cmd, opts]) =>
      fishOptionLines(appName, quoteForShell(`__${appName}_cmd ${cmd}`), opts),
    ),
    ...ORGANISE_SUBCOMMANDS.map(
      ({ name, purpose }) =>
        `complete -c ${appName} -n ${fishConditionAt(2, ['organise'])} -F -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    `complete -c ${appName} -n ${fishConditionAt(2, ['organise'])} -F -a '(${appName} kinds 2>/dev/null)'`,
    ...TRIM_SUBCOMMANDS.map(
      ({ name, purpose }) => `complete -c ${appName} -n ${fishConditionAt(2, ['trim'])} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    ...SHORTCUT_SUBCOMMANDS.map(
      ({ name, purpose }) => `complete -c ${appName} -n ${fishConditionAt(2, ['shortcut'])} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    ...BUILD_LESSONS_SUBCOMMANDS.map(
      ({ name, purpose }) =>
        `complete -c ${appName} -n ${fishConditionAt(2, ['build-lessons'])} -F -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    ...BROWSER_SUBCOMMANDS.map(
      ({ name, purpose }) =>
        `complete -c ${appName} -n ${fishConditionAt(2, ['browser'])} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    ...BROWSER_ALLOW_SUBCOMMANDS.map(
      ({ name, purpose }) =>
        `complete -c ${appName} -n ${fishSubcommandCondition('browser', 'allow', 3)} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    `complete -c ${appName} -n ${quoteForShell(`set -l t (__${appName}_tokens); test (count $t) -ge 4; and test "$t[2]" = browser; and test "$t[3]" = allow; and contains -- $t[4] remove rm del delete`)} -a '(${appName} browser allow list --plain 2>/dev/null)'`,
    `complete -c ${appName} -n ${fishSubcommandCondition('browser', 'theme', 3)} -a 'light dark'`,
    `complete -c ${appName} -n ${fishSubcommandCondition('browser', 'scroll', 3)} -a 'up down left right'`,
    ...Object.entries(BROWSER_SUBCOMMAND_OPTIONS).flatMap(([sub, opts]) =>
      fishOptionLines(appName, fishSubcommandCondition('browser', sub), opts),
    ),
    `complete -c ${appName} -n ${fishConditionAt(2, ['completions'])} -a ${quoteForShell(shells.join(' '))}`,
    ...(['run', 'plan', 'start'] as const).map(
      cmd =>
        `complete -c ${appName} -n ${quoteForShell(`__${appName}_at 2 ${cmd}; and not string match -q -- "-*" (commandline -ct)`)} -a '(${appName} _complete fish ${cmd} 2>/dev/null)'`,
    ),
    ...(['ask', 'prompt'] as const).map(
      cmd =>
        `complete -c ${appName} -n ${quoteForShell(`set -l t (__${appName}_tokens); test (count $t) -ge 2; and test "$t[2]" = ${cmd}; and not string match -q -- "-*" (commandline -ct); and begin; test (count $t) -eq 2; or string match -qr -- "^#?(plan|handoff|doc):" (commandline -ct); end`)} -a '(${appName} _complete fish ${cmd} 2>/dev/null)'`,
    ),
    `complete -c ${appName} -n ${quoteForShell(`set -l t (__${appName}_tokens); test (count $t) -eq 3; and test "$t[2]" = show; and not string match -q -- "-*" (commandline -ct)`)} -a '(set -l t (__${appName}_tokens); ${appName} _complete fish show $t[3] 2>/dev/null)'`,
    `complete -c ${appName} -n ${fishConditionAt(2, [...commandsTakingFiles, 'tick', 'open', 'run-check', 'mark-verified', 'build-packet', 'stuck-packet'])} -F`,
    `complete -c ${appName} -n ${fishConditionAt(3, ['check'])} -F`,
  ]

  const zshBrowserOptCases = Object.entries(BROWSER_SUBCOMMAND_OPTIONS)
    .map(([sub, opts]) => {
      const varName = `browser_${sub.replaceAll('-', '_')}_opts`
      return `      ${sub})\n        ${zshOptionArray(varName, opts).replaceAll('\n', '\n        ')}\n        _describe 'option' ${varName}\n        ;;`
    })
    .join('\n')

  const zshTopOptCases = Object.entries(commandOptionMap)
    .map(([cmd, opts]) => {
      const varName = `cmd_${cmd.replaceAll('-', '_')}_opts`
      return `  ${cmd})\n    ${zshOptionArray(varName, opts).replaceAll('\n', '\n    ')}\n    _describe 'option' ${varName}\n    ;;`
    })
    .join('\n')

  const zshScript = `#compdef ${appName}
${zshEntryArray('workdesk_namespaces', TOP_LEVEL_NAMESPACES)}
${zshEntryArray('workdesk_ai_commands', namespaceEntries('ai'))}
${zshEntryArray('workdesk_doc_commands', namespaceEntries('doc'))}
${zshEntryArray('workdesk_app_commands', namespaceEntries('app'))}
${zshEntryArray('workdesk_dev_commands', namespaceEntries('dev'))}
${zshEntryArray('browser_commands', BROWSER_SUBCOMMANDS)}
${zshEntryArray('browser_allow_commands', BROWSER_ALLOW_SUBCOMMANDS)}
${zshEntryArray('trim_commands', TRIM_SUBCOMMANDS)}
${zshEntryArray('shortcut_commands', SHORTCUT_SUBCOMMANDS)}
${zshEntryArray('organise_commands', ORGANISE_SUBCOMMANDS)}
${zshEntryArray('build_lessons_commands', BUILD_LESSONS_SUBCOMMANDS)}
if (( CURRENT == 2 )); then
  _describe 'namespace' workdesk_namespaces
  return
fi
if [[ $words[2] == (ai|doc|app|dev) ]]; then
  if (( CURRENT == 3 )); then
    case $words[2] in
      ai) _describe 'ai command' workdesk_ai_commands ;;
      doc) _describe 'doc command' workdesk_doc_commands ;;
      app) _describe 'app command' workdesk_app_commands ;;
      dev) _describe 'dev command' workdesk_dev_commands ;;
    esac
    return
  fi
  words=( "$words[1]" "\${words[@]:2}" )
  (( CURRENT-- ))
fi
if [[ $words[2] == browser ]]; then
  if (( CURRENT == 3 )); then
    _describe 'browser command' browser_commands
  elif [[ ($words[3] == verify || $words[3] == start) && $words[CURRENT-1] == --theme ]]; then
    compadd -- light dark
  elif [[ $words[3] == press && $words[CURRENT-1] == --modifier ]]; then
    compadd -- alt ctrl meta shift
  elif [[ ($words[3] == verify || $words[3] == screenshot) && ($words[CURRENT-1] == --spec || $words[CURRENT-1] == --before) ]]; then
    _files
  elif [[ $words[CURRENT] == -* ]]; then
    case $words[3] in
${zshBrowserOptCases}
    esac
  elif (( CURRENT == 4 )); then
    case $words[3] in
      allow) _describe 'allow command' browser_allow_commands ;;
      theme) compadd -- light dark ;;
      scroll) compadd -- up down left right ;;
    esac
  elif (( CURRENT >= 5 )) && [[ $words[3] == allow && ($words[4] == remove || $words[4] == rm || $words[4] == del || $words[4] == delete) ]]; then
    compadd -- \${(f)"$(${appName} browser allow list --plain 2>/dev/null)"}
  fi
elif [[ $words[2] == inspect && $words[CURRENT-1] == --theme ]]; then
  compadd -- light dark
elif [[ $words[2] == inspect && $words[CURRENT-1] == --save-spec ]]; then
  _files
elif [[ ($words[2] == search || $words[2] == organise) && $words[CURRENT-1] == --kind ]]; then
  compadd -- \${(f)"$(${appName} kinds 2>/dev/null)"}
elif [[ ($words[2] == save || $words[2] == plan-draft || $words[2] == plan) && $words[CURRENT-1] == --in ]]; then
  _files -/
elif [[ ($words[2] == save && $words[CURRENT-1] == --from-draft) || ($words[2] == stuck-packet && $words[CURRENT-1] == --log) ]]; then
  _files
elif [[ $words[CURRENT] == -* ]]; then
  case $words[2] in
${zshTopOptCases}
  esac
elif (( CURRENT == 3 )); then
  case $words[2] in
    ${commandsTakingKind.join('|')}) compadd -- \${(f)"$(${appName} kinds 2>/dev/null)"} ;;
    run|plan|start|ask|prompt)
      local -a doc_refs
      doc_refs=(\${(f)"$(${appName} _complete zsh "$words[2]" 2>/dev/null)"})
      (( \${#doc_refs} )) && _describe 'document' doc_refs
      ;;
    trim) _describe 'trim command' trim_commands ;;
    shortcut) _describe 'shortcut command' shortcut_commands ;;
    build-lessons) _describe 'build-lessons command' build_lessons_commands; _files ;;
    completions) compadd ${shells.join(' ')} ;;
    ${commandsTakingFiles.join('|')}|tick|open|run-check|mark-verified|build-packet|stuck-packet) _files ;;
    organise) _describe 'organise command' organise_commands; compadd -- \${(f)"$(${appName} kinds 2>/dev/null)"}; _files -/ ;;
  esac
elif (( CURRENT > 3 )) && [[ ($words[2] == ask || $words[2] == prompt) && ($words[CURRENT] == (plan|handoff|doc):* || $words[CURRENT] == '#'* ) ]]; then
  local -a doc_refs
  doc_refs=(\${(f)"$(${appName} _complete zsh "$words[2]" 2>/dev/null)"})
  (( \${#doc_refs} )) && _describe 'document' doc_refs
elif (( CURRENT == 4 )) && [[ $words[2] == show && $words[CURRENT] != -* ]]; then
  local -a doc_refs
  doc_refs=(\${(f)"$(${appName} _complete zsh show "$words[3]" 2>/dev/null)"})
  (( \${#doc_refs} )) && _describe 'document' doc_refs
elif (( CURRENT == 4 )) && [[ $words[2] == check ]]; then
  _files
fi`

  const bashBrowserFlagCases = Object.entries(BROWSER_SUBCOMMAND_OPTIONS)
    .map(([sub, opts]) => `        ${sub}) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(opts))} -- "$current")) ;;`)
    .join('\n')

  const bashScript = `_${appName}_docs() {
  local _wd_completions _wd_ifs
  _wd_completions=$(${appName} _complete bash "$@" 2>/dev/null)
  if [ -n "$_wd_completions" ]; then
    _wd_ifs="$IFS"
    IFS=$'\\n'
    COMPREPLY=($_wd_completions)
    IFS="$_wd_ifs"
  fi
}
_${appName}() {
  local current="\${COMP_WORDS[COMP_CWORD]}"
  local prev="\${COMP_WORDS[COMP_CWORD-1]}"
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=($(compgen -W ${quoteForShell(TOP_LEVEL_NAMESPACES.map(ns => ns.name).join(' '))} -- "$current"))
    return
  fi
  case "\${COMP_WORDS[1]}" in
    ai|doc|app|dev)
      if [ "$COMP_CWORD" -eq 2 ]; then
        case "\${COMP_WORDS[1]}" in
          ai) COMPREPLY=($(compgen -W ${quoteForShell(NAMESPACE_SUBCOMMANDS.ai.join(' '))} -- "$current")) ;;
          doc) COMPREPLY=($(compgen -W ${quoteForShell(NAMESPACE_SUBCOMMANDS.doc.join(' '))} -- "$current")) ;;
          app) COMPREPLY=($(compgen -W ${quoteForShell(NAMESPACE_SUBCOMMANDS.app.join(' '))} -- "$current")) ;;
          dev) COMPREPLY=($(compgen -W ${quoteForShell(NAMESPACE_SUBCOMMANDS.dev.join(' '))} -- "$current")) ;;
        esac
        return
      fi
      COMP_WORDS=("\${COMP_WORDS[0]}" "\${COMP_WORDS[@]:2}")
      COMP_CWORD=$((COMP_CWORD - 1))
      prev="\${COMP_WORDS[COMP_CWORD-1]}" ;;
  esac
  case "\${COMP_WORDS[1]}" in
    browser)
      if [ "$COMP_CWORD" -eq 2 ]; then
        COMPREPLY=($(compgen -W ${quoteForShell(BROWSER_SUBCOMMANDS.map(item => item.name).join(' '))} -- "$current"))
        return
      fi
      case "\${COMP_WORDS[2]}" in
        verify|start)
          if [ "$prev" = "--theme" ]; then
            COMPREPLY=($(compgen -W 'light dark' -- "$current"))
            return
          fi
          if [ "$prev" = "--spec" ] || [ "$prev" = "--before" ]; then
            COMPREPLY=($(compgen -f -- "$current"))
            return
          fi ;;
        press)
          if [ "$prev" = "--modifier" ]; then
            COMPREPLY=($(compgen -W 'alt ctrl meta shift' -- "$current"))
            return
          fi ;;
        screenshot)
          if [ "$prev" = "--before" ]; then
            COMPREPLY=($(compgen -f -- "$current"))
            return
          fi ;;
      esac
      case "$current" in
        -*)
          case "\${COMP_WORDS[2]}" in
${bashBrowserFlagCases}
          esac ;;
        *)
          if [ "$COMP_CWORD" -eq 3 ]; then
            case "\${COMP_WORDS[2]}" in
              allow) COMPREPLY=($(compgen -W ${quoteForShell(BROWSER_ALLOW_SUBCOMMANDS.map(item => item.name).join(' '))} -- "$current")) ;;
              theme) COMPREPLY=($(compgen -W 'light dark' -- "$current")) ;;
              scroll) COMPREPLY=($(compgen -W 'up down left right' -- "$current")) ;;
            esac
          elif [ "$COMP_CWORD" -ge 4 ] && [ "\${COMP_WORDS[2]}" = "allow" ]; then
            case "\${COMP_WORDS[3]}" in
              remove|rm|del|delete) COMPREPLY=($(compgen -W "$(${appName} browser allow list --plain 2>/dev/null)" -- "$current")) ;;
            esac
          fi ;;
      esac ;;
    trim)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(TRIM_OPTIONS))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W ${quoteForShell(TRIM_SUBCOMMANDS.map(item => item.name).join(' '))} -- "$current")) ;;
      esac ;;
    shortcut)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(SHORTCUT_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W ${quoteForShell(SHORTCUT_SUBCOMMANDS.map(item => item.name).join(' '))} -- "$current")) ;;
      esac ;;
    save)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(SAVE_OPTIONS_GUIDE))} -- "$current")) ;;
        *) COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    check)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(CHECK_OPTIONS_GUIDE))} -- "$current")) ;;
        *) COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    template|open) COMPREPLY=($(compgen -f -- "$current")) ;;
    tick)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(tickOptions))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    run-check)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(RUN_CHECK_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    mark-verified)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(MARK_VERIFIED_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    build-lessons)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(BUILD_LESSONS_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -W 'record' -- "$current")) ;;
      esac ;;
    build-packet)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(BUILD_PACKET_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -- "$current")) ;;
      esac ;;
    stuck-packet)
      if [ "$prev" = "--log" ]; then
        COMPREPLY=($(compgen -f -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(STUCK_PACKET_OPTIONS_GUIDE))} -- "$current")) ;;
          *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -f -- "$current")) ;;
        esac
      fi ;;
    plan-draft)
      if [ "$prev" = "--in" ]; then
        COMPREPLY=($(compgen -d -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(PLAN_DRAFT_OPTIONS_GUIDE))} -- "$current")) ;;
        esac
      fi ;;
    park)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(PARK_OPTIONS_GUIDE))} -- "$current")) ;;
      esac ;;
    spend)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(SPEND_OPTIONS_GUIDE))} -- "$current")) ;;
      esac ;;
    digest-days)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(DIGEST_DAYS_OPTIONS_GUIDE))} -- "$current")) ;;
      esac ;;
    raw)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(RAW_OPTIONS_GUIDE))} -- "$current")) ;;
      esac ;;
    list)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(listOptions))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current")) ;;
      esac ;;
    show)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(SHOW_OPTIONS_GUIDE))} -- "$current")) ;;
        *)
          if [ "$COMP_CWORD" -eq 2 ]; then
            COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current"))
          elif [ "$COMP_CWORD" -eq 3 ]; then
            _${appName}_docs show "\${COMP_WORDS[2]}" "$current"
          fi ;;
      esac ;;
    run)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(RUN_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && _${appName}_docs run "$current" ;;
      esac ;;
    plan)
      if [ "$prev" = "--in" ]; then
        COMPREPLY=($(compgen -d -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(PLAN_OPTIONS_GUIDE))} -- "$current")) ;;
          *) [ "$COMP_CWORD" -eq 2 ] && _${appName}_docs plan "$current" ;;
        esac
      fi ;;
    start)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(START_OPTIONS_GUIDE))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && _${appName}_docs start "$current" ;;
      esac ;;
    ask|prompt)
      case "$current" in
        -*)
          if [ "\${COMP_WORDS[1]}" = "prompt" ]; then
            COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(PROMPT_OPTIONS_GUIDE))} -- "$current"))
          else
            COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(ASK_OPTIONS_GUIDE))} -- "$current"))
          fi ;;
        *)
          if [ "$COMP_CWORD" -eq 2 ] || [[ "$current" == '#'* ]] || [[ "$current" == plan:* ]] || [[ "$current" == handoff:* ]] || [[ "$current" == doc:* ]]; then
            _${appName}_docs "\${COMP_WORDS[1]}" "$current"
          fi ;;
      esac ;;
    inspect)
      if [ "$prev" = "--theme" ]; then
        COMPREPLY=($(compgen -W 'light dark' -- "$current"))
      elif [ "$prev" = "--save-spec" ]; then
        COMPREPLY=($(compgen -f -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(INSPECT_OPTIONS_GUIDE))} -- "$current")) ;;
        esac
      fi ;;
    probe|graph-probe)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(PROBE_OPTIONS_GUIDE))} -- "$current")) ;;
      esac ;;
    assign) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current")) ;;
    archive)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(archiveOptions))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current")) ;;
      esac ;;
    search)
      if [ "$COMP_CWORD" -ge 3 ] && [ "$prev" = "--kind" ]; then
        COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(searchOptions))} -- "$current")) ;;
        esac
      fi ;;
    organise)
      if [ "$COMP_CWORD" -ge 3 ] && [ "$prev" = "--kind" ]; then
        COMPREPLY=($(compgen -W "$(${appName} kinds 2>/dev/null)" -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(flagsOf(ORGANISE_OPTIONS_GUIDE))} -- "$current")) ;;
          *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -d -W "${ORGANISE_SUBCOMMANDS.map(item => item.name).join(' ')} $(${appName} kinds 2>/dev/null)" -- "$current")) ;;
        esac
      fi ;;
    completions) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W ${quoteForShell(shells.join(' '))} -- "$current")) ;;
  esac
}
complete -F _${appName} ${appName}`

  return {
    fish: fishLines.join('\n'),
    zsh: zshScript,
    bash: bashScript,
  }
}

const atomicWriteText = (filePath: string, content: string): void => {
  mkdirSync(dirname(filePath), { recursive: true })
  const target = existsSync(filePath) ? realpathSync(filePath) : filePath
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644
  const temp = `${target}.workdesk-${process.pid}-${Date.now()}`
  try {
    writeFileSync(temp, content, { mode })
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const RC_BLOCK_PATTERN = new RegExp(
  `${escapeRegExp(RC_START_MARKER)}[\\s\\S]*?${escapeRegExp(RC_END_MARKER)}\\r?\\n?`,
  'g',
)

const upsertMarkedRcBlock = (
  rcFile: string,
  block: string,
  alreadyConfiguredPattern: RegExp,
): 'added' | 'updated' | 'unchanged' => {
  const existing = existsSync(rcFile) ? readFileSync(rcFile, 'utf8') : ''
  const blockWithNewline = `${block}\n`
  if (existing.includes(RC_START_MARKER) && existing.includes(RC_END_MARKER)) {
    const updated = existing.replace(RC_BLOCK_PATTERN, () => blockWithNewline)
    if (updated === existing) return 'unchanged'
    atomicWriteText(rcFile, updated)
    return 'updated'
  }
  if (alreadyConfiguredPattern.test(existing)) {
    return 'unchanged'
  }
  const separator = existing === '' ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n'
  atomicWriteText(rcFile, `${existing}${separator}${blockWithNewline}`)
  return 'added'
}

const stripMarkedRcBlock = (rcFile: string): boolean => {
  if (!existsSync(rcFile)) return false
  const existing = readFileSync(rcFile, 'utf8')
  if (!existing.includes(RC_START_MARKER) || !existing.includes(RC_END_MARKER)) return false
  const stripped = existing.replace(RC_BLOCK_PATTERN, '').replace(/\n{3,}/g, '\n\n').trimEnd()
  if (stripped === '') {
    rmSync(rcFile, { force: true })
  } else {
    atomicWriteText(rcFile, `${stripped}\n`)
  }
  return true
}

export const enableShellCompletions = (completions: { fish: string; zsh: string; bash: string }): string => {
  const shell = basename(process.env.SHELL ?? '')
  try {
    if (shell === 'zsh') {
      const zshRc = join(process.env.ZDOTDIR || homedir(), '.zshrc')
      const zshDir = dirname(completions.zsh)
      const defaultZshDir = join(homedir(), '.local', 'share', 'zsh', 'site-functions')
      const dirExpr = zshDir === defaultZshDir ? '"$HOME/.local/share/zsh/site-functions"' : quoteForShell(zshDir)
      const block = [
        RC_START_MARKER,
        `fpath=(${dirExpr} $fpath)`,
        'if (( $+functions[compdef] )); then',
        '  (( $+functions[_workdesk] )) && unfunction _workdesk',
        '  autoload -Uz _workdesk && compdef _workdesk workdesk',
        'else',
        '  autoload -Uz compinit && compinit',
        'fi',
        RC_END_MARKER,
      ].join('\n')
      const status = upsertMarkedRcBlock(
        zshRc,
        block,
        new RegExp(`zsh/site-functions|${escapeRegExp(zshDir)}`),
      )
      if (status === 'added' || status === 'updated') {
        return `Enabled zsh completions in ${zshRc} (open a new terminal, or run: source ${zshRc})\n`
      }
      return ''
    }
    if (shell === 'bash') {
      const bashRc = join(homedir(), '.bashrc')
      const defaultBashFile = join(homedir(), '.local', 'share', 'bash-completion', 'completions', 'workdesk')
      const fileExpr =
        completions.bash === defaultBashFile
          ? '"$HOME/.local/share/bash-completion/completions/workdesk"'
          : quoteForShell(completions.bash)
      const block = [
        RC_START_MARKER,
        `[ -r ${fileExpr} ] && . ${fileExpr}`,
        RC_END_MARKER,
      ].join('\n')
      const status = upsertMarkedRcBlock(
        bashRc,
        block,
        new RegExp(`bash-completion/completions/workdesk|${escapeRegExp(completions.bash)}`),
      )
      if (status === 'added' || status === 'updated') {
        return `Enabled bash completions in ${bashRc} (open a new terminal, or run: source ${bashRc})\n`
      }
      return ''
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return `Shell completions were written, but your shell rc file could not be updated: ${msg}.\n`
  }
  return ''
}

export const disableShellCompletions = (): string => {
  const candidates = [
    join(process.env.ZDOTDIR || homedir(), '.zshrc'),
    join(homedir(), '.bashrc'),
  ]
  const cleaned: string[] = []
  for (const rcFile of candidates) {
    try {
      if (stripMarkedRcBlock(rcFile)) {
        cleaned.push(rcFile)
      }
    } catch {
      // Leave unreadable rc files untouched during uninstall.
    }
  }
  if (cleaned.length === 0) return ''
  return `Removed shell completion lines from:\n${cleaned.map(file => `  ${file}\n`).join('')}`
}
