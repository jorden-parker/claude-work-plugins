export const PICKUP_COMMAND = 'workdesk:pickup'
export const PICKUP_HAIKU_COMMAND = 'workdesk:pickup-haiku'
export const PARK_COMMAND = 'workdesk:park'
export const TRIM_COMMAND = 'workdesk:trim'
export const HANDOFF_COMMAND = 'workdesk:handoff'
export const BUILD_COMMAND = 'workdesk:build'

export const COMMANDS_THAT_PICK = [
  { command: 'workdesk:build', typed: '', kind: 'plan', verb: 'Build', activityUpdate: { isBuildActive: true } },
  {
    command: 'workdesk:plan',
    typed: 'simplify',
    kind: 'plan',
    verb: 'Simplify',
    activityUpdate: { fromPickup: false, hasPlanned: true, isBuildActive: false },
  },
  {
    command: 'workdesk:doc',
    typed: 'refresh',
    kind: 'doc',
    verb: 'Refresh',
    activityUpdate: {},
  },
] as const

export const COMMANDS_WITH_WORDS = [
  {
    typedAs: ['/workdesk:setup', '/setup'],
    words: [
      { text: 'command', description: 'the workdesk command for your terminal' },
      { text: 'voice', description: 'how you write, for drafts that sound like you' },
      { text: 'goals', description: 'the goals of your review period' },
      { text: 'epics', description: 'the epics you work on, with their notes and repositories' },
      { text: 'tools', description: 'the tools you build and share with teammates' },
    ],
  },
  {
    typedAs: ['/workdesk:plan', '/plan'],
    words: [{ text: 'simplify', description: 'redo a saved plan into smaller, proven steps' }],
  },
  {
    typedAs: ['/workdesk:doc', '/doc'],
    words: [{ text: 'refresh', description: 're-verify a saved codebase doc against current code' }],
  },
  {
    typedAs: ['/workdesk:tidy', '/tidy'],
    words: [
      { text: 'all', description: 'tidy all saved plans and handoffs' },
      { text: 'names', description: "find and strip people's names from saved documents" },
      { text: 'plan', description: 'tidy saved plans' },
      { text: 'handoff', description: 'tidy saved handoffs' },
    ],
  },
  {
    typedAs: ['/workdesk:organise', '/organise'],
    words: [
      { text: 'handoff', description: 'sort only the handoffs' },
      { text: 'plan', description: 'sort only the plans' },
      { text: 'undo', description: 'put back what the last clean-up moved' },
    ],
  },
  {
    typedAs: ['/workdesk:trim', '/trim'],
    words: [
      { text: 'allow', description: 'allow a tool or mcp__<server> prefix in allowlist mode' },
      { text: 'apply', description: 'enable strict allowlist mode (core tools + allowed only)' },
      { text: 'off', description: 'disable specific tool names or an mcp__<server> prefix' },
      { text: 'on', description: 're-enable specific trimmed tools or an mcp__<server> prefix' },
      { text: 'reset', description: 're-enable all Claude Code tools' },
      { text: 'status', description: 'show live tool snapshot and trim status' },
    ],
  },
  {
    typedAs: ['/workdesk:pickup', '/pickup'],
    words: [
      { text: 'list', description: 'list saved documents' },
      { text: 'handoff', description: 'pick up the newest unfinished handoff' },
      { text: 'plan', description: 'pick up a saved plan' },
      { text: 'log', description: 'pick up a saved work log' },
      { text: 'epic', description: 'load a saved epic' },
      { text: 'tool', description: 'load a saved tool you build' },
      { text: 'doc', description: 'load a saved codebase doc' },
      { text: 'context', description: 'load a saved context document' },
      { text: 'ticket', description: 'load a saved ticket draft' },
      { text: 'review', description: 'load a saved review' },
      { text: 'pr-guide', description: 'load a saved PR guide' },
      { text: 'day', description: 'load a saved day record' },
      { text: 'goals', description: 'load saved goals' },
      { text: 'progress', description: 'load a saved progress report' },
      { text: 'draft', description: 'load a saved draft' },
      { text: 'voice', description: 'load your saved voice profile' },
    ],
  },
] as const

export const HARD_STEP_AGENT = 'workdesk:hard-step'
export const PLAN_UPDATER_AGENT = 'workdesk:plan-updater'
export const STEP_WORKER_AGENT = 'workdesk:step-worker'
export const PLAN_READER_AGENT = 'workdesk:plan-reader'
export const PLAN_SCOUT_AGENT = 'workdesk:plan-scout'
export const STEP_RECOVERY_AGENT = 'workdesk:step-recovery'
export const BUILD_VERIFIER_AGENT = 'workdesk:build-verifier'
export const FOCUSED_VERIFIER_AGENT = 'workdesk:focused-verifier'
export const UI_CRITIC_AGENT = 'workdesk:ui-critic'
export const EXPLORE_AGENT = 'Explore'
export const BUILD_AGENTS = [
  HARD_STEP_AGENT,
  PLAN_UPDATER_AGENT,
  STEP_RECOVERY_AGENT,
  BUILD_VERIFIER_AGENT,
  FOCUSED_VERIFIER_AGENT,
  UI_CRITIC_AGENT,
]

export const STRONG_MODEL_PATTERN = /opus|fable/i
export const LOCAL_MODEL_PATTERN = /local|qwen|llama|deepseek|mistral|ollama|gemma/i
export const NON_LOCAL_CLAUDE_MODEL_PATTERN = /opus|fable|sonnet|haiku/i
export const BEDROCK_ARN_PATTERN = /^arn:aws(?:-us-gov|-cn)?:bedrock:/i
export const OPUS_SCOUT_MODEL_PATTERN =
  /^(?:opus|(?:(?:arn:aws(?:-us-gov|-cn)?:bedrock:[^/]+\/)?(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\.)?claude-opus-\d+(?:-\d+)*(?:-v\d+(?::\d+)?(?::\d+k)?|:\d+)?)(?:\[1m\])?$/i
export const HAIKU_SCOUT_MODEL_PATTERN =
  /^(?:haiku|(?:(?:arn:aws(?:-us-gov|-cn)?:bedrock:[^/]+\/)?(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\.)?claude-haiku-\d+(?:-\d+)*(?:-v\d+(?::\d+)?(?::\d+k)?|:\d+)?)(?:\[1m\])?$/i
export const HAIKU_4_5_WINDOW_GUARD_TOKENS = 170_000
export const HAIKU_4_5_WINDOW_GUARD_PCT = 85
export const NO_PLAN_SCOUT = 'Continue discovery in this planning session without a scout. Do not try another scout.'
export const SCOUT_PATH_PATTERN =
  /`([^`\r\n]+)`|"([^"\r\n]+)"|'([^'\r\n]+)'|(?:^|\s)((?:\.{1,2}[\\/]|\/|[A-Za-z]:[\\/])[^\s`"',;()<>]+)/g
export const SCOUT_PRIVATE_PATH_PATTERN =
  /(?:^|[\\/])(?:\.git|\.bare|\.claude|\.agents|\.codex|\.aws|\.env(?:\.[^\\/]+)?|node_modules|id_(?:rsa|ed25519)|[^\\/]+\.(?:pem|p12|pfx|key))(?:[\\/]|$)/i
export const SCOUT_UNSAFE_PATTERN =
  /^(?:[\\/]|[A-Za-z]:|~)|\.\.|\\|[{,]\/|(?:^|[\\/{,])(?:\.git|\.bare|\.claude|\.agents|\.codex|\.aws|\.env|node_modules|id_rsa|id_ed25519)/i
export const MAX_SCOUT_CHECKOUTS = 8
export const PLAN_SCOUT_WRAPUP_TURN = 12
export const PLAN_SCOUT_WRAPUP_DENY =
  'Scout read budget reached — stop calling tools now and immediately write your concise report (at most 700 words) from the evidence you already gathered.'
export const PLAN_READER_WRAPUP_TURN = 13
export const PLAN_READER_WRAPUP_DENY =
  'Teach-Back read budget reached — stop calling tools now and immediately write your 3-line Teach-Back report from the evidence you already gathered.'
export const PLAN_UPDATER_WRAPUP_TURN = 17
export const PLAN_UPDATER_WRAPUP_DENY =
  'plan-updater turn budget reached — stop inspecting, validate the saved plan with `workdesk check` if edited, and return your structured report now.'
export const STEP_WORKER_WRAPUP_TURN = 32
export const STEP_WORKER_WRAPUP_NOTE =
  'Workdesk turn budget warning: You are at turn 32 of 40. Finish only the current check and return your concise report now rather than starting another item.'
export const PLAN_READER_MUTATING_BASH_DENY =
  'workdesk:plan-reader is strictly read-only. Do not modify repository files or run mutating git/repo commands.'
export const WORKTREE_TOOL_DENY =
  'Workdesk blocks creating or switching worktrees during active plan builds and build/verification subagents. Stay in the active checkout.'
export const BROWSER_ALLOW_MUTATION_DENY =
  'Workdesk blocks agents from modifying the browser URL allowlist or overriding WORKDESK_BROWSER_ALLOWED_URLS / WORKDESK_BROWSER_EXTRA_ORIGINS. Ask the user to run `workdesk browser allow add <url>` in their terminal instead.'
export const MARK_VERIFIED_GATE_DENY =
  'Workdesk verification gate: run independent Sonnet verification (focused-verifier or build-verifier) and obtain an explicit PASS on the unchanged state before running `workdesk mark-verified`.'
export const PLAN_CONTRACT_TAMPER_DENY =
  'Workdesk plan contract guard: during /workdesk:build, only ticks (- [x]), subtasks (  - [ ]), and screenshots may be edited in the saved plan. Escalate plan or check changes to workdesk:plan-updater instead.'
export const STEP_WORKER_CACHE_HARD_DENY =
  'Workdesk cache watchdog: Parent Opus 5m prompt cache expires in <30s — stop editing and return your report immediately.'

export const DO_THE_HARD_STEP_HERE =
  'This session already runs on a model as strong as the hard-step subagent, which would only read everything again. Do this step here yourself, and every later hard step of this run too. Start no other subagent for them.'
export const DO_THE_PLAN_UPDATE_HERE =
  'This session already runs on a model as strong as the plan-updater subagent. Record the build lesson BEFORE editing via `workdesk build-lessons record "<plan file>" <step number or review> haiku opus`, update the saved plan directly here, run `workdesk check`, and continue.'
export const PLAN_UPDATER_MISSING_LESSON_STOP_BLOCK =
  'Workdesk build-lessons guard: you have not recorded a build lesson yet. Run `workdesk build-lessons record "<plan file>" <stuck step number or review> haiku opus` with single-line JSON `{"why":"...","lesson":"...","category":"..."}` on stdin (<= 220 chars each, no code fences, URLs, angle-bracket tags, emails, or secrets) before returning your report (or report `Lesson: failed` with the exact error if recording is impossible).'
export const PLAN_UPDATER_EDIT_BEFORE_LESSON_NOTE =
  'Workdesk build-lessons reminder: you edited the plan before recording a build lesson. Run `workdesk build-lessons record "<plan file>" <stuck step number or review> haiku opus` now before finishing so the stuck-step finding is saved to Build lessons.'
export const STUCK_PLAN_UPDATE_LESSON_NOTE =
  'Note: This request updates a saved plan because Haiku or a build got stuck. Record the build lesson BEFORE editing or replacing the plan via `workdesk build-lessons record "<plan file or #plan:id>" <step number or review> haiku opus` with single-line JSON `{"why":"...","lesson":"...","category":"..."}` on stdin (unless `workdesk build-lessons "<plan file>"` already has that finding).'
export const PLAN_UPDATER_REPO_EDIT_DENY =
  'workdesk:plan-updater may only edit the active saved plan document (read-only on repository code). Do not modify repository files or run mutating git/repo commands.'
export const PLAN_UPDATER_NON_PLAN_DOC_DENY =
  'workdesk:plan-updater may only edit the active saved plan document (not other Workdesk documents).'
export const DO_THE_RECOVERY_HERE =
  'Do not delegate code edits to Sonnet (workdesk:step-recovery). Escalate blocked build steps straight to workdesk:hard-step (Opus), or do the step here if already on Opus.'
export const NO_PAID_BUILD_AGENT =
  'This is a local-model session. Do not start a paid subagent. Keep the changes, stop at any blocked step, and report independent verification as pending.'
export const SONNET_CODE_EDIT_DENY =
  'Workdesk blocks repository code edits from Sonnet subagents to keep Sonnet read-only. Escalate to workdesk:hard-step (Opus) or edit directly in the main session (set WORKDESK_ALLOW_SONNET_EDITS=1 to override).'
export const HARD_STEP_SONNET_DENY =
  'Workdesk refused spawning workdesk:hard-step because it would resolve to Sonnet (which cannot edit repository code). Check ANTHROPIC_DEFAULT_OPUS_MODEL and CLAUDE_CODE_SUBAGENT_MODEL_FORCE, or set WORKDESK_ALLOW_SONNET_EDITS=1 to override.'
export const STEP_WORKER_REQUIRES_OPUS =
  'workdesk:step-worker may only be spawned from a foreground Opus parent session (not local, Haiku, Sonnet, fork, teammate, workflow, or resume). Do the item in this session instead.'
export const STEP_WORKER_HAIKU_5_5_DENY =
  'Workdesk refused spawning workdesk:step-worker because Haiku 5.5 is not confirmed (Haiku 4.5 or unpinned Bedrock default risks costly retry loops). Pin ANTHROPIC_DEFAULT_HAIKU_MODEL to Claude Haiku 5.5, or set WORKDESK_HAIKU_WORKER=1 if using an opaque Bedrock inference-profile ARN for Haiku 5.5.'
export const STEP_WORKER_DISABLED_DENY =
  'workdesk:step-worker is disabled for this session (WORKDESK_HAIKU_WORKER=0 or an earlier spawn resolved to a non-Haiku-5.5 model). Do the remaining items here instead.'
export const STEP_WORKER_CONCURRENT_DENY =
  'Another workdesk:step-worker is already running. Run at most one step-worker at a time in the foreground.'
export const STEP_WORKER_ISOLATION_DENY =
  'workdesk:step-worker must edit in the active checkout (never with worktree isolation). Retry without isolation or do the item here.'
export const BUILD_AGENT_ISOLATION_DENY =
  'Workdesk build helpers and verifiers must run in the active checkout (never with worktree isolation). Retry without isolation.'
export const STEP_WORKER_DOC_DENY =
  'workdesk:step-worker must never edit Workdesk documents. Return your report so the parent Opus session can verify evidence and tick the item.'
export const STEP_WORKER_CLI_DENY =
  'workdesk:step-worker may only run `workdesk show`, `workdesk list`, or `workdesk browser` from the workdesk CLI.'
export const STEP_WORKER_GIT_DENY =
  'workdesk:step-worker must not run stateful git commands (commit, push, reset, checkout, switch, restore, stash, clean, rebase, worktree). Leave edits in the working tree for the parent session.'
export const BATON_PLAN_DEFAULT_MIN_OPEN_ITEMS = 10
export const PICKUP_HAIKU_MAX_CONTEXT_TOKENS = 40_000
export const HAIKU_READY_LINE_PATTERN = /^Haiku-ready:\s*(\d+)\/(\d+)\s*$/m
export const CONTINUED_BY_PLAN_LINE_PATTERN = /^Continued by:\s*#plan:(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)/m

export const PICKER_PANE = 'workdesk-picker'
export const PICKER_HINT = 'Arrows move, Enter picks, Esc cancels.'
export const NOTHING_PICKED_TEXT = 'Nothing picked.'
export const KIND_PICKED_WITH_NO_ARGUMENTS = 'handoff'
export const LISTED_DOCUMENT_PATTERN = /^(\S+) {2}(.+?\/([^/]+)\.md) {2}(.*?)(?: {2}\[(\d+\/\d+)\])?$/
export const REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g
export const REFERENCE_TYPED_SO_FAR_PATTERN = /^#(?:([a-z][a-z0-9-]*)(?::([a-z0-9-]*))?)?$/
export const EXIT_CODE_WHEN_NOT_A_KIND = 2
export const DOCUMENT_PATH_PATTERN = /\/(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\.md/g
export const PLAN_DRAFT_PATH_PATTERN =
  /^(?:\/|[A-Za-z]:[\\/])(?:[^\\/]+[\\/])*workdesk-plan-draft-[A-Za-z0-9]{6}[\\/]plan\.md$/
export const OPENED_LINE_PATTERN = /^(?:File|Saved [a-z-]+): .*\/([^/]+)\.md$/gm
export const OPENING_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?(?:show|save|tick)\b/
export const SAVING_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?save\b/
export const ARCHIVING_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?archive\b/
export const CHECKING_OR_SAVING_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?(?:save|check|archive|tick)\b/
export const TICKING_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?tick\b/
export const MARK_VERIFIED_COMMAND_PATTERN = /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?mark-verified\b/
export const ARCHIVED_DOC_LINE_PATTERN = /^(?:Archived|Already archived:) #([a-z][a-z0-9-]*):([a-z0-9-]+)$/m
export const RECORD_KEEPING_COMMAND_PATTERN =
  /\b(?:workdesk|workdesk\.mjs)["']?\s+[a-z]|\bgit\s+(?:add|commit|push|status|diff|log|show|branch)\b|^\s*cd(?:\s|$)/
export const PARK_LIST_FLAGS_PATTERN = /^--(?:list|all)(?:\s+--(?:list|all))*$/
export const BUILD_COMMAND_TEXT_PATTERN = /^\/(?:workdesk:)?build(?:\s|$)/
export const FILE_CHANGING_TOOLS = ['Edit', 'Write', 'NotebookEdit']
export const HOTKEYS = '123456789'
export const MAX_PICKER_ROWS = 14
export const AUTOCOMPLETE_CACHE_TTL_MS = 4000
export const DIRTY_SESSION_WORK_CALLS = 8
export const CHECKPOINT_NUDGE_WORK_CALLS = 25
export const CACHE_COOLING_WORK_CALLS = 12
export const CACHE_COOLING_IDLE_MS = 5 * 60 * 1000
export const CACHE_COOLING_IDLE_1H_MS = 60 * 60 * 1000
export const CACHE_COOLING_MIN_RECACHE_TOKENS = 40_000
export const READ_HEAVY_MIN_CALLS = 12
export const OPUS_TOAST_MIN_WORK_CALLS = 6
export const LOW_EFFORT_COMMANDS = [
  'workdesk:handoff',
  'workdesk:log',
  'workdesk:organise',
] as const
export const BUILD_PRESERVING_COMMANDS = [
  'workdesk:build',
  'workdesk:pickup-haiku',
  'workdesk:handoff',
  'workdesk:log',
] as const

export const PITSTOP_PANE = 'workdesk-pitstop'
export const DEFAULT_PITSTOP_TOKENS = 100_000
export const DEFAULT_PITSTOP_1M_TOKENS = 150_000
export const LARGE_WINDOW_THRESHOLD = 500_000
export const DEFAULT_PITSTOP_USD = 0
export const DEFAULT_PITSTOP_OPUS_TURNS = 25
export const PITSTOP_SNOOZE_TOKENS = 40_000
export const PITSTOP_SNOOZE_USD = 2.0
export const PITSTOP_SNOOZE_TURNS = 15
export const PITSTOP_COLD_CACHE_TOKENS = 80_000
export const PITSTOP_MIN_WORK_CALLS = 4
export const PITSTOP_EXEMPT_COMMAND_PATTERN = /^\/(?:(?:workdesk:)?(?:handoff|plan|park|trim)|clear|compact)(?:\s|$)/i

export const BATON_PANE = 'workdesk-baton'
// The same values as CLAUDE_SETTINGS in scripts/claude-settings.mjs.
export const DEFAULT_AUTO_HANDOFF_PCT = 50
export const DEFAULT_AUTO_HANDOFF_TOKENS = 150_000
export const PLAN_AUTO_HANDOFF_CEILING_PCT = 60
export const PLAN_AUTO_HANDOFF_CEILING_TOKENS = 165_000
export const PLAN_MAX_PLAIN_TURNS = 3
export const SILENCED_AUTO_HANDOFF_CEILING_PCT = 85
export const BUILD_RESET_HAIKU_5_5_TOKENS = 90_000
export const BUILD_RESET_DEFAULT_TOKENS = 120_000
export const BUILD_RESET_TICK_HAIKU_5_5_TOKENS = 70_000
export const BUILD_RESET_TICK_DEFAULT_TOKENS = 100_000
export const BUILD_RESET_SNOOZE_TOKENS = 40_000
export const BUILD_RESET_SNOOZE_PCT = 15
export const BUILD_RESET_GRACE_WORK_CALLS = 6
export const BUILD_RESET_HARD_HEADROOM_PCT = 5
export const BUILD_THRASH_FAILED_BASH = 3
export const BUILD_THRASH_EDITS_WITHOUT_PROGRESS = 10
export const BUILD_THRASH_SAME_FILE_EDITS = 4
export const BUILD_THRASH_IDENTICAL_FAILS = 3
export const BUILD_THRASH_SIGNATURE_FAILS = 2
export const DEFAULT_OUTPUT_BUDGET_HAIKU_BYTES = 10_000
export const DEFAULT_OUTPUT_BUDGET_OPUS_BYTES = 24_000
export const CACHE_EXPIRY_ALERT_MS = 45_000
export const CACHE_EXPIRY_MIN_TOKENS = 50_000
export const CLEAR_RESUME_TTL_MS = 30_000
export const PRE_MODEL_SWITCH_MIN_TOKENS = 60_000
export const STEP_WORKER_WARN_REMAINING_MS = 90_000
export const STEP_WORKER_URGENT_REMAINING_MS = 30_000
export const STEP_WORKER_WARN_ELAPSED_MS = 3 * 60 * 1000
export const STEP_WORKER_URGENT_ELAPSED_MS = 4 * 60 * 1000
export const AUTO_HANDOFF_MIN_WORK_CALLS = 4
export const AUTO_HANDOFF_HIGH_CONTEXT_PCT = 60
export const AUTO_HANDOFF_GRACE_WORK_CALLS = 3
export const AUTO_HANDOFF_HARD_HEADROOM_PCT = 3
export const SPEND_USAGE_FALLBACK_CACHE_MS = 15_000
export const AUTO_HANDOFF_SNOOZE_PCT = 15
export const AUTO_HANDOFF_SNOOZE_TOKENS = 50_000
export const AUTO_HANDOFF_MAX_PCT = 95
export const SAVED_HANDOFF_LINE_PATTERN = /^Saved handoff: .*[/\\]([^/\\]+)\.md$/m
export const LINKED_PLAN_HANDOFF_PATTERN =
  /Continue #plan:(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+) by typing \/workdesk:build/
export const LINKED_PLAN_FALLBACK_PATTERN = /#plan:(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)/
export const HANDOFF_SKILL_PATTERN = /^\s*\/?(?:workdesk:)?handoff\s*$/i
export const HANDOFF_TOOL_NAME_PATTERN = /^(?:(?:workdesk[:_-])?handoff|mcp__[a-z0-9_-]+__handoff)$/i
export const PICKUP_SKILL_PATTERN = /^\s*\/?(?:workdesk:)?pickup\s*$/i
export const NEW_HANDOFF_ARG_PATTERN = /^--new(?:\s|$)/i
const SHELL_ENV_PREFIX = `(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\\s;&|]+)\\s+)*`
const WORKDESK_CMD_PREFIX = `(?:node\\s+)?["']?(?:\\$\\{?[A-Za-z_][A-Za-z0-9_]*\\}?\\/)?(?:[^;\\s"'|&]+\\/)?(?:workdesk|workdesk\\.mjs)["']?`
const WORKDESK_NAMESPACE_OPT = '(?:(?:ai|doc|app|dev)\\s+)?'
export const HANDOFF_SAFE_BASH_SEGMENT_PATTERN = new RegExp(
  `^(?:${SHELL_ENV_PREFIX}${WORKDESK_CMD_PREFIX}\\s+${WORKDESK_NAMESPACE_OPT}(?:save|check|list|show|template|browser|park|assign|search|tick)\\b|git\\s+(?:status|log|diff|branch|rev-parse|show)\\b|cd(?:\\s|$))`,
)
export const BUILD_RESET_SAFE_BASH_SEGMENT_PATTERN = new RegExp(
  `^(?:${SHELL_ENV_PREFIX}${WORKDESK_CMD_PREFIX}\\s+${WORKDESK_NAMESPACE_OPT}(?:check|list|show|tick|mark-verified|build-lessons|run-check|stuck-packet|build-packet)\\b|git\\s+(?:status|log|diff|branch|rev-parse|show)\\b|cd(?:\\s|$))`,
)
export const AUTO_HANDOFF_DENY_MESSAGE =
  'Workdesk Auto-Handoff: Context limit reached. Stop current work immediately — do not edit code or run non-handoff commands. Run /workdesk:handoff (ticking any finished plan steps and saving via `workdesk save`), then stop.'
export const AUTO_HANDOFF_ALREADY_SAVED_DENY =
  'Workdesk Auto-Handoff: Handoff already saved for this session. Give a brief 2-line summary of current state and first next step, then stop so the user can continue in a fresh session.'

export const PICKUP_NON_HANDOFF_WORDS: ReadonlySet<string> = new Set(
  COMMANDS_WITH_WORDS.filter(({ typedAs }) => typedAs.some(name => name === '/workdesk:pickup'))
    .flatMap(({ words }) => words.map(word => word.text.toLowerCase()))
    .filter(word => word !== 'handoff'),
)
export const SAFE_DOCUMENT_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+$/
export const HANDOFF_DIR_PATTERN = /[/\\]Handoffs[/\\]/i
export const DOCUMENT_FILE_ID_PATTERN = /[/\\](\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\.md$/
export const REPLACED_HANDOFF_LINE_PATTERN = /^Replaces: .*[/\\]([^/\\]+)\.md$/m
export const SHOWN_FILE_LINE_PATTERN = /^File:\s*(.+)$/m
export const SHOWN_INACTIVE_OR_FOREIGN_PATTERN = /^(?:Replaced by|Archived|Repo mismatch):/m
export const WORKDESK_SHOW_COMMAND_PATTERN = /\b(?:workdesk["']?|workdesk\.mjs["']?)\s+(?:(?:ai|doc|app|dev)\s+)?show\b/i
export const SHOW_HANDOFF_COMMAND_PATTERN = /\b(?:workdesk["']?|workdesk\.mjs["']?)\s+(?:(?:ai|doc|app|dev)\s+)?show\s+handoff(?:\s|$)/i
export const SHOW_PLAN_COMMAND_PATTERN = /\b(?:workdesk["']?|workdesk\.mjs["']?)\s+(?:(?:ai|doc|app|dev)\s+)?show\s+plan(?:\s|$)/i
export const PLAN_DIR_PATTERN = /[/\\]Plans[/\\]/i
export const PLAN_FRONT_MATTER_KIND_PATTERN = /^kind:\s*plan\s*$/m
export const SAVED_PLAN_LINE_PATTERN = /^Saved plan: .*[/\\]([^/\\]+)\.md$/m
export const SEARCH_HANDOFF_LINE_PATTERN = /^#handoff:(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\s{2}/gm
export const BASH_HANDOFF_PATH_PATTERN = /[/\\]Handoffs[/\\][^'"\s;&|]*?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\.md\b/i
export const HANDOFF_FRONT_MATTER_KIND_PATTERN = /^kind:\s*handoff\s*$/m
export const ARCHIVED_FRONT_MATTER_PATTERN = /^archived:\s*/m
export const REPLACES_FRONT_MATTER_PATTERN = /^replaces:\s*(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\s*$/m
export const WORKDESK_SAVE_SEGMENT_PATTERN = new RegExp(
  `^(\\s*${SHELL_ENV_PREFIX}${WORKDESK_CMD_PREFIX}\\s+${WORKDESK_NAMESPACE_OPT}save)\\b(.*)$`,
)
export const REPLACES_FLAG_PATTERN = /(?:^|\s)--replaces(?:=|\s|$)/
export const REPLACES_FLAG_VALUE_PATTERN =
  /(?:^|\s)--replaces(?:=|\s+)["']?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)["']?(?=\s|$)/
export const IN_FLAG_PATTERN = /(?:^|\s)--in(?:=|\s|$)/
export const HANDOFF_LAYOUT_ARG_PATTERN = /(?:^|[/\\'"\s])handoff\.json(?=['"\s]|$)/i
export const OTHER_LAYOUT_ARG_PATTERN = /\.json(?=['"\s]|$)/i
export const HANDOFF_SHORTHAND_SAVE_ARG_PATTERN = /^\s+(?:--no-open\s+)*handoff(?:\s|$)/i
export const LIST_FOREIGN_SECTION_PATTERN = /^(?:From other repositories\b[^\r\n]*:|For every project:)/m
export const NO_DOCUMENTS_SAVED_PATTERN = /^No documents saved\b/m

export const FOCUS_STYLE_NAME_PATTERN = /^(?:workdesk:)?focus$/i
export const FOCUS_STYLE_PERIODIC_TURNS = 4
export const FOCUS_STYLE_PERIODIC_TOKENS = 25_000
export const FOCUS_STYLE_PARAGRAPH_CHARS = 420
export const FOCUS_STYLE_TOTAL_CHARS = 2_400
