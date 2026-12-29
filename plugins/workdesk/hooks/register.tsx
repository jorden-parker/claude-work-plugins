import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptAutocompleteInput, PromptAutocompleteSuggestion, Register, ToolCallInput } from 'claude-code'

import type { OpenChecklist, PitStopPrompt, SavedDocument, SessionActivity } from '../types'

const PICKUP_COMMAND = 'workdesk:pickup'
const PARK_COMMAND = 'workdesk:park'
// Each command that works on one saved document, as it is typed when it names none.
const COMMANDS_THAT_PICK = [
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
// Each command whose first word is one of a few, which the typeahead lists while that word is typed.
const COMMANDS_WITH_WORDS = [
  {
    // The command can also be typed without the name of the plugin.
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
const HARD_STEP_AGENT = 'workdesk:hard-step'
const PLAN_READER_AGENT = 'workdesk:plan-reader'
const PLAN_SCOUT_AGENT = 'workdesk:plan-scout'
const STEP_RECOVERY_AGENT = 'workdesk:step-recovery'
const BUILD_VERIFIER_AGENT = 'workdesk:build-verifier'
const FOCUSED_VERIFIER_AGENT = 'workdesk:focused-verifier'
const BUILD_AGENTS = [HARD_STEP_AGENT, STEP_RECOVERY_AGENT, BUILD_VERIFIER_AGENT, FOCUSED_VERIFIER_AGENT]
const STRONG_MODEL_PATTERN = /opus|fable/i
const LOCAL_MODEL_PATTERN = /local|qwen|llama|deepseek|mistral|ollama|gemma/i
const NON_LOCAL_CLAUDE_MODEL_PATTERN = /opus|fable|sonnet|haiku/i
const OPUS_SCOUT_MODEL_PATTERN = /^(?:opus|(?:((?:us|eu|apac|global)\.)?anthropic\.)?claude-opus-\d+(?:-\d+)*(?:-v\d+:\d+)?)(?:\[1m\])?$/i
const HAIKU_SCOUT_MODEL_PATTERN = /^(?:haiku|(?:(?:(?:us|eu|apac|global)\.)?anthropic\.)?claude-haiku-\d+(?:-\d+)*(?:-v\d+:\d+)?)(?:\[1m\])?$/i
const NO_PLAN_SCOUT = 'Continue discovery in this planning session without a scout. Do not try another scout.'
const SCOUT_PATH_PATTERN = /`([^`\r\n]+)`|"([^"\r\n]+)"|'([^'\r\n]+)'|(?:^|\s)((?:\.{1,2}[\\/]|\/|[A-Za-z]:[\\/])[^\s`"',;()<>]+)/g
const SCOUT_PRIVATE_PATH_PATTERN = /(?:^|[\\/])(?:\.git|\.bare|\.claude|\.agents|\.codex|\.aws|\.env(?:\.[^\\/]+)?|node_modules|id_(?:rsa|ed25519)|[^\\/]+\.(?:pem|p12|pfx|key))(?:[\\/]|$)/i
const SCOUT_UNSAFE_PATTERN = /^(?:[\\/]|[A-Za-z]:|~)|\.\.|\\|[{,]\/|(?:^|[\\/{,])(?:\.git|\.bare|\.claude|\.agents|\.codex|\.aws|\.env|node_modules|id_rsa|id_ed25519)/i
const MAX_SCOUT_CHECKOUTS = 8
const DO_THE_HARD_STEP_HERE =
  'This session already runs on a model as strong as the hard-step subagent, which would only read everything again. Do this step here yourself, and every later hard step of this run too. Start no other subagent for them.'
const DO_THE_RECOVERY_HERE =
  'This session already runs on Sonnet or a stronger model. Do the bounded implementation recovery here, without another subagent.'
const NO_PAID_BUILD_AGENT =
  'This is a local-model session. Do not start a paid subagent. Keep the changes, stop at any blocked step, and report independent verification as pending.'
const PICKER_PANE = 'workdesk-picker'
const PICKER_HINT = 'Arrows move, Enter picks, Esc cancels.'
const NOTHING_PICKED_TEXT = 'Nothing picked.'
const KIND_PICKED_WITH_NO_ARGUMENTS = 'handoff'
const LISTED_DOCUMENT_PATTERN = /^(\S+) {2}(.+?\/([^/]+)\.md) {2}(.*?)(?: {2}\[(\d+\/\d+)\])?$/
const REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g
const REFERENCE_TYPED_SO_FAR_PATTERN = /^#(?:([a-z][a-z0-9-]*)(?::([a-z0-9-]*))?)?$/
const EXIT_CODE_WHEN_NOT_A_KIND = 2
const DOCUMENT_PATH_PATTERN = /\/(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\.md/g
const PLAN_DRAFT_PATH_PATTERN = /^(?:\/|[A-Za-z]:[\\/])(?:[^\\/]+[\\/])*workdesk-plan-draft-[A-Za-z0-9]{6}[\\/]plan\.md$/
const OPENED_LINE_PATTERN = /^(?:File|Saved [a-z-]+): .*\/([^/]+)\.md$/gm
const OPENING_COMMAND_PATTERN = /\bworkdesk["']?\s+(?:show|save)\b/
const SAVING_COMMAND_PATTERN = /\bworkdesk["']?\s+save\b/
const CHECKING_OR_SAVING_COMMAND_PATTERN = /\bworkdesk["']?\s+(?:save|check)\b/
const RECORD_KEEPING_COMMAND_PATTERN =
  /\bworkdesk["']?\s+[a-z]|\bgit\s+(?:add|commit|push|status|diff|log|show|branch)\b|^\s*cd(?:\s|$)/
const PARK_LIST_FLAGS_PATTERN = /^--(?:list|all)(?:\s+--(?:list|all))*$/
const BUILD_COMMAND_TEXT_PATTERN = /^\/(?:workdesk:)?build(?:\s|$)/
const FILE_CHANGING_TOOLS = ['Edit', 'Write', 'NotebookEdit']
const HOTKEYS = '123456789'
const MAX_PICKER_ROWS = 14
const AUTOCOMPLETE_CACHE_TTL_MS = 4000
const DIRTY_SESSION_WORK_CALLS = 8
const CHECKPOINT_NUDGE_WORK_CALLS = 25
const CACHE_COOLING_WORK_CALLS = 12
const CACHE_COOLING_IDLE_MS = 5 * 60 * 1000
const PITSTOP_PANE = 'workdesk-pitstop'
const DEFAULT_PITSTOP_TOKENS = 120_000
const DEFAULT_PITSTOP_USD = 3.0
const PITSTOP_SNOOZE_TOKENS = 40_000
const PITSTOP_SNOOZE_USD = 2.0
const PITSTOP_MIN_WORK_CALLS = 4
const PITSTOP_EXEMPT_COMMAND_PATTERN = /^\/(?:(?:workdesk:)?(?:handoff|park)|clear|compact)(?:\s|$)/i

const INITIAL_SESSION_ACTIVITY: SessionActivity = {
  workCalls: 0,
  callsSinceCheckpoint: 0,
  hasPlanned: false,
  isBuildActive: false,
  hasNudgedCheckpoint: false,
  fromPickup: false,
}

const savedDocuments = atom(
  { plugin: 'workdesk', key: 'savedDocuments' } as const,
  [],
  { shape: 'saved-documents-1' },
)

const openChecklists = atom(
  { plugin: 'workdesk', key: 'openChecklists' } as const,
  [],
  { shape: 'open-checklists-1' },
)

const sessionActivity = atom(
  { plugin: 'workdesk', key: 'sessionActivity' } as const,
  INITIAL_SESSION_ACTIVITY,
  { shape: 'session-activity-1' },
)

const pitStopPrompt = atom(
  { plugin: 'workdesk', key: 'pitStopPrompt' } as const,
  null,
  { shape: 'pit-stop-prompt-1' },
)

type ListedDocument = SavedDocument & { kind: string; path: string }

const parseListedDocuments = (listOutput: string): ListedDocument[] =>
  listOutput.split('\n').flatMap(line => {
    const [, kind, path, id, title, progress] = LISTED_DOCUMENT_PATTERN.exec(line) ?? []

    return kind !== undefined && path !== undefined && id !== undefined && title !== undefined
      ? [{ kind, path, id, title, ...(progress === undefined ? {} : { progress }) }]
      : []
  })

const nowMs = ($: EngineInterface): Promise<number> => $.clock.now().catch(() => Date.now())

const parsePositiveNumber = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback
  }

  const trimmed = raw.trim()

  if (trimmed === '') {
    return fallback
  }

  const parsed = Number(trimmed)

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

type SpendHealth = {
  contextTokens: number
  totalUsd: number
  turns: number
  model: string
}

const parseSpendHealth = (stdout: string): SpendHealth | undefined => {
  try {
    const parsed: unknown = JSON.parse(stdout)

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }

    const record = parsed as Record<string, unknown>

    if (
      typeof record.contextTokens !== 'number' ||
      !Number.isFinite(record.contextTokens) ||
      typeof record.totalUsd !== 'number' ||
      !Number.isFinite(record.totalUsd)
    ) {
      return undefined
    }

    return {
      contextTokens: record.contextTokens,
      totalUsd: record.totalUsd,
      turns: typeof record.turns === 'number' && Number.isFinite(record.turns) ? record.turns : 0,
      model: typeof record.model === 'string' ? record.model : '',
    }
  } catch {
    return undefined
  }
}

const describeSavedAt = (documentId: string): string =>
  `${documentId.slice(0, 10)} ${documentId.slice(11, 13)}:${documentId.slice(13, 15)}`

const listSavedDocuments = async ($: EngineInterface, ...onlyOfKind: string[]): Promise<ListedDocument[]> => {
  const listed = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'list', ...onlyOfKind])

  return listed.exitCode === 0 ? parseListedDocuments(listed.stdout) : []
}

const idsNamedIn = (text: string, pattern: RegExp): string[] =>
  Array.from(text.matchAll(pattern), ([, id]) => id).filter(id => id !== undefined)

const pathOrCommandOf = (e: ToolCallInput): string => {
  if (e.tool === 'Bash') {
    return e.command.split('<<')[0] ?? ''
  }

  if (e.tool === 'NotebookEdit') {
    return 'notebook_path' in e && typeof e.notebook_path === 'string' ? e.notebook_path : ''
  }

  return e.tool === 'Read' || e.tool === 'Edit' || e.tool === 'Write' ? e.file_path : ''
}

const documentsOpenedBy = (e: ToolCallInput, output: string): string[] => {
  const pathOrCommand = pathOrCommandOf(e)

  return [
    ...idsNamedIn(pathOrCommand, DOCUMENT_PATH_PATTERN),
    ...(e.tool === 'Bash' && OPENING_COMMAND_PATTERN.test(pathOrCommand) ? idsNamedIn(output, OPENED_LINE_PATTERN) : []),
  ]
}

const isDocumentEdited = (e: ToolCallInput): boolean =>
  FILE_CHANGING_TOOLS.includes(e.tool) && idsNamedIn(pathOrCommandOf(e), DOCUMENT_PATH_PATTERN).length > 0

const isSaveCommand = (e: ToolCallInput): boolean =>
  e.tool === 'Bash' && SAVING_COMMAND_PATTERN.test(pathOrCommandOf(e))

const isSaveOrCheckCommand = (e: ToolCallInput): boolean =>
  e.tool === 'Bash' && CHECKING_OR_SAVING_COMMAND_PATTERN.test(pathOrCommandOf(e))

const isRecordKeepingBash = (command: string): boolean => {
  const segments = command
    .split(/&&|\|\||;|\|/)
    .map(segment => segment.trim())
    .filter(Boolean)

  return segments.every(segment => RECORD_KEEPING_COMMAND_PATTERN.test(segment))
}

const isWork = (e: ToolCallInput, isReadOnly: boolean): boolean =>
  e.tool === 'Bash'
    ? !isReadOnly && !isRecordKeepingBash(e.command)
    : FILE_CHANGING_TOOLS.includes(e.tool) && idsNamedIn(pathOrCommandOf(e), DOCUMENT_PATH_PATTERN).length === 0 &&
      !((e.tool === 'Write' || e.tool === 'Edit') && PLAN_DRAFT_PATH_PATTERN.test(e.file_path))

const hasItemsLeft = (progress: string): boolean => {
  const [done, total] = progress.split('/')

  return done !== total
}

const rememberOpened = async ($: EngineInterface, ids: string[]): Promise<void> => {
  if (ids.length === 0) {
    return
  }

  const alreadyOpen = await read($, openChecklists)
  const newlyOpened = ids.filter(id => !alreadyOpen.some(checklist => checklist.id === id))

  if (newlyOpened.length === 0) {
    return
  }

  const opened = (await listSavedDocuments($)).flatMap(({ id, progress }): OpenChecklist[] =>
    newlyOpened.includes(id) && progress !== undefined && hasItemsLeft(progress)
      ? [{ id, progress, isWorkedOn: false }]
      : [],
  )

  await update(
    $,
    openChecklists,
    checklists => [...checklists, ...opened.filter(({ id }) => !checklists.some(checklist => checklist.id === id))],
    { lasts: 'transcript' },
  )
}

// These agents run plan checks independently and do none of its implementation.
const isReadOnlyPlanAgent = async ($: EngineInterface, agentId: string | undefined): Promise<boolean> =>
  agentId !== undefined && (await $.agent.list()).some(({ id, type }) =>
    id === agentId && (type === PLAN_READER_AGENT || type === PLAN_SCOUT_AGENT || type === BUILD_VERIFIER_AGENT || type === FOCUSED_VERIFIER_AGENT),
  )

const rememberWork = async ($: EngineInterface): Promise<void> => {
  if ((await read($, openChecklists)).some(checklist => !checklist.isWorkedOn)) {
    await update(
      $,
      openChecklists,
      checklists => checklists.map(checklist => ({ ...checklist, isWorkedOn: true })),
      { lasts: 'transcript' },
    )
  }
}

const askToTick = (documents: ListedDocument[]): string =>
  [
    'You did work after opening a saved Workdesk checklist, and ticked nothing in it:',
    ...documents.map(({ kind, id, path, progress }) => `- #${kind}:${id} (${progress} ticked): ${path}`),
    '',
    'Look at its items again now.',
    '- For each item that is finished and checked, change its `- [ ]` to `- [x]` in that file.',
    '- For an item that has work left, leave it unticked and write what is left under it as `  - [ ] ` subtasks.',
    '- When you change an item, correct the section that says where the work stands too, such as `## Current state` in a handoff, so that it agrees with the ticks.',
    '- When this work belongs to none of its items, change nothing.',
    '',
    'Then reply briefly with what you ticked (or that nothing in the checklist was finished).',
  ].join('\n')

const loadAsReference = async ($: EngineInterface, reference: string): Promise<string[]> => {
  const [kind = '', idPart = ''] = reference.slice(1).split(':')
  const shown = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'show', kind, idPart])

  if (shown.exitCode === EXIT_CODE_WHEN_NOT_A_KIND) {
    return []
  }

  return [
    shown.exitCode === 0
      ? `The user's message names this saved ${kind} as ${reference}. It is reference only: answer from it, and do not pick it up or continue its work unless the user asks. When the user does ask for work that is an item of its checklist, change its \`- [ ]\` to \`- [x]\` in the file as soon as the item is finished and checked, and correct the section that says where the work stands, such as \`## Current state\` in a handoff, so that it agrees with the ticks. It may be older than the repository.\n\n${shown.stdout}`
      : `${reference} could not be loaded. Tell the user what the workdesk command said:\n${shown.stderr}`,
  ]
}

const isFinished = ({ progress }: ListedDocument): boolean => progress !== undefined && !hasItemsLeft(progress)

const unfinishedFirst = (documents: ListedDocument[]): ListedDocument[] => [
  ...documents.filter(document => !isFinished(document)),
  ...documents.filter(isFinished),
]

type Picked = { id: string } | 'nothing picked' | 'nothing to pick'

const pickDocument = async ($: EngineInterface, kind: string, verb: string): Promise<Picked> => {
  const documents = unfinishedFirst(await listSavedDocuments($, kind))

  if (documents.length < 2) {
    return 'nothing to pick'
  }

  await update($, savedDocuments, () => documents)
  const picker = await $.ui.open({
    id: PICKER_PANE,
    title: `${verb}: ${kind}`,
    focus: true,
    closeOnEscape: true,
    holdToasts: true,
    rows: Math.min(documents.length + 1, MAX_PICKER_ROWS),
    wait: true,
  })

  if (!picker.isPlaced) {
    return 'nothing to pick'
  }

  return typeof picker.value === 'string' ? { id: picker.value } : 'nothing picked'
}

const isNamedBy = (kindTyped: string, idPartTyped: string | undefined) => (document: ListedDocument): boolean =>
  idPartTyped === undefined
    ? document.kind.startsWith(kindTyped)
    : document.kind === kindTyped && document.id.includes(idPartTyped)

// A word typed in full is left out, because nothing of it is left to complete.
const wordsToComplete = ({ text, start, token }: PromptAutocompleteInput): PromptAutocompleteSuggestion[] => {
  const typedBefore = text.slice(0, start).trimEnd()
  const typedSoFar = token.toLowerCase()

  return COMMANDS_WITH_WORDS.filter(({ typedAs }) => typedAs.some(name => name === typedBefore)).flatMap(({ words }) =>
    words.filter(word => word.text.startsWith(typedSoFar) && word.text !== typedSoFar),
  )
}

// Only a directory explicitly named in a new planning request can be added.
// Resolve a linked worktree to its checkout, never to its bare project container.
const scoutCheckoutPaths = (args: string): string[] => [...new Set(
  Array.from(args.matchAll(SCOUT_PATH_PATTERN), match => match.slice(1).find(value => value !== undefined) ?? '')
    .filter(path => /[\\/]/.test(path) && !/^(?:[a-z]+:\/\/|[\\/]{2})/i.test(path)),
)]

const absoluteScoutPath = (cwd: string, path: string): string =>
  /^(?:\/|[A-Za-z]:[\\/])/.test(path) ? path : `${cwd.replace(/[\\/]$/, '')}/${path}`

const checkoutRoot = async ($: EngineInterface, path: string): Promise<string | undefined> => {
  const directory = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  if (directory?.kind !== 'dir' || directory.realPath === undefined) return undefined
  const git = await $.process.run(['git', '-C', directory.realPath, 'rev-parse', '--show-toplevel'])
  if (git.exitCode !== 0 || git.stdout.trim() === '') return undefined
  const root = await $.fs.stat(git.stdout.trim(), { resolve: true }).catch(() => undefined)
  return root?.kind === 'dir' ? root.realPath : undefined
}

const scoutRootsFor = async ($: EngineInterface, args: string): Promise<string[]> => {
  const named = scoutCheckoutPaths(args)
  if (named.length === 0 || named.length > MAX_SCOUT_CHECKOUTS) return []
  const cwd = await $.session.cwd()
  const active = await checkoutRoot($, cwd)
  if (active === undefined) return []
  const roots = await Promise.all(named.map(async path => {
    const directory = await $.fs.stat(absoluteScoutPath(cwd, path), { resolve: true }).catch(() => undefined)
    if (directory?.kind !== 'dir' || directory.realPath === undefined) return undefined
    const root = await checkoutRoot($, directory.realPath)
    return root === directory.realPath ? root : undefined
  }))
  if (roots.some(root => root === undefined)) return []
  const unique = [...new Set([active, ...roots.filter((root): root is string => root !== undefined)])]
  return unique.length > 1 ? unique : []
}

const scopedScoutCall = async ($: EngineInterface, e: ToolCallInput): Promise<ToolCallInput | undefined> => {
  const tool = e as { tool: string; file_path?: string; path?: string; pattern?: string; glob?: string }
  const path = tool.tool === 'Read' ? tool.file_path : ['Glob', 'Grep'].includes(tool.tool) ? tool.path : undefined
  if (typeof path !== 'string' || path.trim() === '') return undefined
  const filePattern = tool.tool === 'Glob' ? tool.pattern : tool.tool === 'Grep' ? tool.glob : undefined
  if ((tool.tool === 'Glob' && typeof filePattern !== 'string') ||
    (typeof filePattern === 'string' && (SCOUT_UNSAFE_PATTERN.test(filePattern) || SCOUT_PRIVATE_PATH_PATTERN.test(filePattern)))) return undefined
  const real = (await $.fs.stat(absoluteScoutPath(await $.session.cwd(), path), { resolve: true }).catch(() => undefined))?.realPath
  if (real === undefined) return undefined
  const roots = (await read($, sessionActivity)).planScoutRoots ?? []
  const allowed = roots.some(root => {
    const separator = /^[A-Za-z]:\\/.test(root) ? '\\' : '/'
    const inside = real === root || real.startsWith(`${root}${separator}`)
    return inside && !SCOUT_PRIVATE_PATH_PATTERN.test(real.slice(root.length))
  })
  if (!allowed) return undefined
  return Object.assign({}, e as object, tool.tool === 'Read' ? { file_path: real } : { path: real }) as ToolCallInput
}

export const register: Register = on => {
  let autocompleteCache: { at: number; documents: ListedDocument[] } | undefined

  on('tool.call', async ($, e, next) => {
    const activity = e.agentId === undefined ? undefined : await read($, sessionActivity)
    const knownScout = e.agentId !== undefined && e.agentId === activity?.planScoutAgentId
    let call = e
    if (knownScout && !activity?.planScoutActive) return { deny: 'This planning scout is no longer authorized.' }
    if (activity?.planScoutActive) {
      const agent = knownScout ? { type: PLAN_SCOUT_AGENT } :
        (await $.agent.list().catch(() => undefined))?.find(({ id }) => id === e.agentId)
      if (agent === undefined) return { deny: 'Cannot identify this child while the planning scout is active. Continue without this call.' }
      if (agent.type === PLAN_SCOUT_AGENT) {
        const scoped = await scopedScoutCall($, e).catch(() => undefined)
        if (scoped === undefined) {
          return { deny: 'The planning scout can only Read, Glob or Grep an explicit authorized checkout path. Do not read secrets, private configuration, Git metadata or another worktree.' }
        }
        call = scoped
      }
    }
    if (e.tool === 'Agent' && e.subagent_type === PLAN_SCOUT_AGENT && e.isolation !== undefined) {
      await update($, sessionActivity, current => ({ ...current, planScoutPending: false }), { lasts: 'transcript' })
      return { deny: `The planning scout must use the existing named checkouts. ${NO_PLAN_SCOUT}` }
    }
    const answer = await next(call)
    if (e.agentId === undefined && e.tool === 'Agent' && e.subagent_type === PLAN_SCOUT_AGENT && (await read($, sessionActivity)).planScoutActive) {
      await update($, sessionActivity, activity => ({ ...activity, planScoutActive: false, planScoutRoots: [] }), { lasts: 'transcript' })
    }

    if (answer.deny === undefined) {
      const documentEdited = isDocumentEdited(e)

      if (documentEdited || isSaveOrCheckCommand(e)) {
        autocompleteCache = undefined
      }

      if (documentEdited || isSaveCommand(e)) {
        await update(
          $,
          sessionActivity,
          activity => ({ ...activity, callsSinceCheckpoint: 0, hasNudgedCheckpoint: false }),
          { lasts: 'transcript' },
        )
      } else if (isWork(e, answer.isReadOnly === true) && !(await isReadOnlyPlanAgent($, e.agentId))) {
        await rememberWork($)
        await update(
          $,
          sessionActivity,
          activity => ({
            ...activity,
            workCalls: activity.workCalls + 1,
            callsSinceCheckpoint: activity.callsSinceCheckpoint + 1,
          }),
          { lasts: 'transcript' },
        )
      }

      await rememberOpened($, documentsOpenedBy(e, answer.text ?? ''))
    }

    return answer
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined && (await read($, sessionActivity)).planScoutAgentId === e.agentId) {
      await update($, sessionActivity, activity => ({ ...activity, planScoutActive: false, planScoutRoots: [] }), { lasts: 'transcript' })
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    const answer = await next(e)

    if (answer.block !== undefined) {
      return answer
    }

    const checklists = await read($, openChecklists)
    let resetBuildActive = false

    if (checklists.some(checklist => checklist.isWorkedOn)) {
      const listed = await listSavedDocuments($)
      const stillOpen = checklists.flatMap(checklist => {
        const document = listed.find(({ id }) => id === checklist.id)

        return document?.progress === undefined ? [] : [{ ...checklist, document, progressNow: document.progress }]
      })
      const leftUnticked = stillOpen.filter(
        ({ isWorkedOn, progress, progressNow }) => isWorkedOn && progress === progressNow,
      )

      if (leftUnticked.length > 0 && !e.stop_hook_active) {
        return { ...answer, block: askToTick(leftUnticked.map(({ document }) => document)) }
      }

      const settled = stillOpen
        .filter(checklist => !leftUnticked.includes(checklist) && hasItemsLeft(checklist.progressNow))
        .map(({ id, progressNow }) => ({ id, progress: progressNow, isWorkedOn: false }))
      await update($, openChecklists, () => settled, { lasts: 'transcript' })
      resetBuildActive = settled.length === 0
    }

    const now = await nowMs($)
    await update(
      $,
      sessionActivity,
      activity => ({
        ...activity,
        lastTurnAt: now,
        ...(activity.planScoutPending || activity.planScoutActive || activity.planScoutRoots?.length
          ? { planScoutPending: false, planScoutActive: false, planScoutRoots: [] }
          : {}),
        ...(resetBuildActive ? { isBuildActive: false } : {}),
      }),
      { lasts: 'transcript' },
    )

    return answer
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const referencesNamed = [...new Set(Array.from(e.text.matchAll(REFERENCE_PATTERN), ([reference]) => reference))]
    const loaded = await Promise.all(referencesNamed.map(reference => loadAsReference($, reference)))
    const references = loaded.flat()
    await rememberOpened($, idsNamedIn(references.join('\n'), OPENED_LINE_PATTERN))

    const [activity, checklists, now] = await Promise.all([
      read($, sessionActivity),
      read($, openChecklists),
      nowMs($),
    ])
    const trimmedText = e.text.trim()
    const notes: string[] = []

    if (
      BUILD_COMMAND_TEXT_PATTERN.test(trimmedText) &&
      activity.fromPickup !== true &&
      (activity.hasPlanned || activity.workCalls >= DIRTY_SESSION_WORK_CALLS)
    ) {
      notes.push(
        'Note: This session already holds prior exploration context; briefly remind the user that typing `/clear` before `/workdesk:build` saves tokens.',
      )
    }

    if (activity.isBuildActive && !trimmedText.startsWith('/') && checklists.length > 0) {
      notes.push(
        "Note: This plain reply runs on the session's default model (which may differ from Haiku); remind the user to prefix `/workdesk:build <answer>` if steps remain.",
      )
    }

    const shouldNudgeCheckpoint =
      activity.callsSinceCheckpoint >= CHECKPOINT_NUDGE_WORK_CALLS && !activity.hasNudgedCheckpoint

    if (shouldNudgeCheckpoint) {
      notes.push(
        `Note: ${activity.callsSinceCheckpoint} work tool calls since the last Workdesk save or checklist edit; suggest a quick \`/workdesk:handoff\` or checklist tick before context grows costly.`,
      )
    }

    if (
      !trimmedText.startsWith('/') &&
      activity.workCalls >= CACHE_COOLING_WORK_CALLS &&
      activity.lastTurnAt !== undefined &&
      now - activity.lastTurnAt >= CACHE_COOLING_IDLE_MS
    ) {
      notes.push(
        'Note: Prompt cache likely expired after 5+ min idle on a large session; mention that /workdesk:handoff + /clear can save tokens if continuing.',
      )
    }

    let pitStopActivityUpdate: Partial<SessionActivity> = {}

    if (
      !activity.pitStopSilenced &&
      activity.workCalls >= PITSTOP_MIN_WORK_CALLS &&
      !PITSTOP_EXEMPT_COMMAND_PATTERN.test(trimmedText)
    ) {
      const [rawTokens, rawUsd] = await Promise.all([
        $.env.get('WORKDESK_PITSTOP_TOKENS').catch(() => undefined),
        $.env.get('WORKDESK_PITSTOP_USD').catch(() => undefined),
      ])
      const envTokens = parsePositiveNumber(rawTokens, DEFAULT_PITSTOP_TOKENS)
      const envUsd = parsePositiveNumber(rawUsd, DEFAULT_PITSTOP_USD)
      const tokenThreshold = activity.pitStopNextTokens ?? envTokens
      const usdThreshold = activity.pitStopNextUsd ?? envUsd

      if (tokenThreshold > 0 || usdThreshold > 0) {
        const spend = await $.process
          .run([`${$.plugin.root}/bin/workdesk`, 'spend', '--current', '--json'])
          .catch(() => undefined)
        const health = spend !== undefined && spend.exitCode === 0 ? parseSpendHealth(spend.stdout) : undefined

        if (health !== undefined) {
          const hitTokens = tokenThreshold > 0 && health.contextTokens >= tokenThreshold
          const hitUsd = usdThreshold > 0 && health.totalUsd >= usdThreshold

          if (hitTokens || hitUsd) {
            const promptState: PitStopPrompt = {
              contextTokens: health.contextTokens,
              totalUsd: health.totalUsd,
              turns: health.turns,
              model: health.model,
              tokenThreshold,
              usdThreshold,
            }
            await update($, pitStopPrompt, () => promptState)

            const pane = await $.ui.open({
              id: PITSTOP_PANE,
              title: 'Pit stop — save tokens?',
              focus: true,
              closeOnEscape: true,
              holdToasts: true,
              rows: 7,
              wait: true,
            })

            const nextSnooze = (): Partial<SessionActivity> => ({
              pitStopNextTokens:
                tokenThreshold > 0 ? Math.max(tokenThreshold, health.contextTokens) + PITSTOP_SNOOZE_TOKENS : 0,
              pitStopNextUsd:
                usdThreshold > 0
                  ? Math.round((Math.max(usdThreshold, health.totalUsd) + PITSTOP_SNOOZE_USD) * 100) / 100
                  : 0,
            })

            if (pane.isPlaced) {
              if (pane.value === 'handoff') {
                pitStopActivityUpdate = { pitStopSilenced: true }
                notes.push(
                  `The user chose 'Save handoff now' from the Workdesk Pit-Stop guardrail (~${Math.round(health.contextTokens / 1000)}k tokens, est. $${health.totalUsd.toFixed(2)}). Do NOT start new work from their message yet. Immediately run /workdesk:handoff for this session, include their message as the first unticked item under ## Next steps so nothing is lost, and tell them to run /clear and /workdesk:pickup.`,
                )
              } else if (pane.value === 'silence') {
                pitStopActivityUpdate = { pitStopSilenced: true }
              } else {
                pitStopActivityUpdate = nextSnooze()
              }
            } else {
              pitStopActivityUpdate = nextSnooze()
              notes.push(
                `Note: This session reached ~${Math.round(health.contextTokens / 1000)}k tokens (est. $${health.totalUsd.toFixed(2)}). Suggest saving a quick /workdesk:handoff + /clear to keep costs low.`,
              )
            }
          }
        }
      }
    }

    await update(
      $,
      sessionActivity,
      current => ({
        ...current,
        lastTurnAt: now,
        ...(e.command?.name !== 'workdesk:plan' && e.turnId === undefined && current.planScoutPending
          ? { planScoutPending: false, planScoutRoots: [] }
          : {}),
        ...(shouldNudgeCheckpoint ? { hasNudgedCheckpoint: true } : {}),
        ...pitStopActivityUpdate,
      }),
      { lasts: 'transcript' },
    )

    const extraContext = [...references, ...notes]

    return extraContext.length === 0 ? next(e) : next({ ...e, context: [...(e.context ?? []), ...extraContext] })
  }).catch(($, e, next) => next(e))

  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const typedSoFar = REFERENCE_TYPED_SO_FAR_PATTERN.exec(e.token)

    if (typedSoFar === null) {
      return next(e)
    }

    const [, kindTyped = '', idPartTyped] = typedSoFar
    const now = Date.now()
    const cached =
      autocompleteCache !== undefined && now - autocompleteCache.at < AUTOCOMPLETE_CACHE_TTL_MS
        ? autocompleteCache.documents
        : undefined
    const [beneath, listed] = await Promise.all([
      next(e),
      cached !== undefined ? undefined : $.process.run([`${$.plugin.root}/bin/workdesk`, 'list', '--fast']),
    ])
    const documents =
      cached !== undefined ? cached : listed !== undefined && listed.exitCode === 0 ? parseListedDocuments(listed.stdout) : []

    if (cached === undefined && listed !== undefined && listed.exitCode === 0) {
      autocompleteCache = { at: now, documents }
    }

    return {
      suggestions: [
        ...documents.filter(isNamedBy(kindTyped, idPartTyped)).map(document => ({
          text: `#${document.kind}:${document.id}`,
          label: document.title,
          description: `${document.kind}${document.progress === undefined ? '' : ` ${document.progress}`} ${describeSavedAt(document.id)}`,
        })),
        ...beneath.suggestions,
      ],
    }
  }).catch(($, e, next) => next(e))

  on('prompt.autocomplete', { text: /^\// }, async ($, e, next) => {
    const beneath = await next(e)

    return { suggestions: [...wordsToComplete(e), ...beneath.suggestions] }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PARK_COMMAND }, async ($, e) => {
    const trimmed = e.args.trim()
    const parkArgs =
      trimmed === ''
        ? ['--list']
        : PARK_LIST_FLAGS_PATTERN.test(trimmed)
          ? trimmed.split(/\s+/)
          : [trimmed]
    const ran = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'park', ...parkArgs])

    return {
      text: (ran.exitCode === 0 ? ran.stdout : ran.stderr || ran.stdout).trim() || 'Parked.',
      isTextDisplayOnly: true,
    }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PICKUP_COMMAND }, async ($, e, next) => {
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    const [kind = KIND_PICKED_WITH_NO_ARGUMENTS] = words
    const picked = words.length > 1 ? 'nothing to pick' : await pickDocument($, kind, 'Pick up')

    if (picked === 'nothing picked') {
      return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
    }

    await update(
      $,
      sessionActivity,
      activity => ({ ...activity, fromPickup: true, isBuildActive: false }),
      { lasts: 'transcript' },
    )

    return picked === 'nothing to pick' ? next(e) : next({ ...e, args: `${kind} ${picked.id}` })
  }).catch(($, e, next) => next(e))

  for (const { command, typed, kind, verb, activityUpdate } of COMMANDS_THAT_PICK) {
    on('command.run', { command }, async ($, e, next) => {
      const picked = e.args.trim().toLowerCase() === typed ? await pickDocument($, kind, verb) : 'nothing to pick'

      if (picked === 'nothing picked') {
        return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
      }

      const newTypedPlan = command === 'workdesk:plan' && ['composer', 'bridge', 'sdk'].includes(e.origin.kind) &&
        e.args.trim() !== '' && !/^simplify(?:\s|$)/i.test(e.args.trim())
      const roots = newTypedPlan ? await scoutRootsFor($, e.args).catch(() => []) : []
      await update($, sessionActivity, activity => ({
        ...activity,
        ...activityUpdate,
        ...(roots.length > 1 || activity.planScoutPending || activity.planScoutActive || activity.planScoutRoots?.length
          ? { planScoutPending: roots.length > 1, planScoutActive: false, planScoutRoots: roots }
          : {}),
      }), { lasts: 'transcript' })

      return picked === 'nothing to pick' ? next(e) : next({ ...e, args: `${typed} ${picked.id}`.trim() })
    }).catch(($, e, next) => next(e))
  }

  on('agent.spawn', async ($, e, next) => {
    if (e.subagentType === PLAN_SCOUT_AGENT) {
      const activity = await read($, sessionActivity)
      if (!activity.planScoutPending || (activity.planScoutRoots?.length ?? 0) < 2) {
        return { deny: `A new typed plan must identify the active checkout and at least one other accessible checkout root. ${NO_PLAN_SCOUT}` }
      }
      await update($, sessionActivity, current => ({ ...current, planScoutPending: false }), { lasts: 'transcript' })
      const [loco, forcedModel, subagentModel] = await Promise.all([
        $.env.get('LOCO_HOME').catch(() => 'unknown'),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL_FORCE').catch(() => 'unknown'),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL').catch(() => 'unknown'),
      ])
      if (e.parentAgentId !== undefined || e.fork || e.isTeammate || e.workflow || e.resume ||
        !OPUS_SCOUT_MODEL_PATTERN.test(e.parentModel) || LOCAL_MODEL_PATTERN.test(e.parentModel) || loco !== undefined ||
        (forcedModel !== undefined && !/^(?:0|false)?$/i.test(forcedModel)) ||
        (subagentModel !== undefined && !HAIKU_SCOUT_MODEL_PATTERN.test(subagentModel))) {
        return { deny: `A scout requires a recognized Opus planning session without a forced subagent model. ${NO_PLAN_SCOUT}` }
      }
      await update($, sessionActivity, current => ({ ...current, planScoutActive: true }), { lasts: 'transcript' })
      const started = await next({ ...e, model: 'haiku', background: false, cwd: activity.planScoutRoots![0],
        prompt: `Authorized checkout roots (read only):\n${activity.planScoutRoots!.join('\n')}\n\n${e.prompt}` })
      await update($, sessionActivity, current => ({
        ...current,
        ...(started.agentId !== undefined ? { planScoutAgentId: started.agentId } : {}),
        ...(started.deny !== undefined || !HAIKU_SCOUT_MODEL_PATTERN.test(started.model)
          ? { planScoutActive: false, planScoutRoots: [] }
          : {}),
      }), { lasts: 'transcript' })
      return started
    }
    if (!BUILD_AGENTS.includes(e.subagentType ?? '')) {
      return next(e)
    }

    const isLocal = LOCAL_MODEL_PATTERN.test(e.parentModel) ||
      (!NON_LOCAL_CLAUDE_MODEL_PATTERN.test(e.parentModel) &&
        (await $.env.get('LOCO_HOME').catch(() => undefined)) !== undefined)

    if (isLocal) {
      return { deny: NO_PAID_BUILD_AGENT }
    }

    if (e.subagentType === HARD_STEP_AGENT && STRONG_MODEL_PATTERN.test(e.parentModel)) {
      return { deny: DO_THE_HARD_STEP_HERE }
    }
    if (e.subagentType === STEP_RECOVERY_AGENT && /sonnet|opus|fable/i.test(e.parentModel)) {
      return { deny: DO_THE_RECOVERY_HERE }
    }

    // Keep the independent verifier even on Sonnet or Opus. A background agent
    // ends the turn, and the model that build sets lasts only for that turn.
    return next({ ...e, background: false })
  }).catch(($, e, next) => e.subagentType === PLAN_SCOUT_AGENT ? { deny: NO_PLAN_SCOUT } : next(e))

  on('ui.render', { component: 'Pane', requestId: PICKER_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const documents = await read($, savedDocuments)

    return (
      <Box flexDirection="column">
        <Text dimColor>{PICKER_HINT}</Text>
        <Box flexDirection="column" overflowY="scroll">
          {documents.map((document, position) => (
            <Button
              key={document.id}
              plain
              {...(position === 0 ? { autoFocus: true as const } : {})}
              {...(position < HOTKEYS.length ? { hotkey: HOTKEYS.charAt(position) } : {})}
              onPress={() => $.ui.close({ id: PICKER_PANE, value: document.id })}
            >
              {document.title}{document.progress === undefined ? '' : ' '}{document.progress === undefined ? null : <Text dimColor>[{document.progress}]</Text>} <Text dimColor>{describeSavedAt(document.id)}</Text>
            </Button>
          ))}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PITSTOP_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const prompt = await read($, pitStopPrompt)

    if (prompt === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No pit-stop summary.</Text>
        </Box>
      )
    }

    const summary = `~${Math.round(prompt.contextTokens / 1000)}k tokens · est. $${prompt.totalUsd.toFixed(2)} · ${prompt.turns} turns${prompt.model ? ` · ${prompt.model}` : ''}`

    return (
      <Box flexDirection="column">
        <Text dimColor>{summary}</Text>
        <Text dimColor>Arrows move, Enter picks, 1-3 selects, Esc continues.</Text>
        <Box flexDirection="column">
          <Button
            key="handoff"
            plain
            autoFocus
            hotkey="1"
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'handoff' })}
          >
            Save handoff now (recommended)
          </Button>
          <Button
            key="snooze"
            plain
            hotkey="2"
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'snooze' })}
          >
            Continue (+40k / +$2)
          </Button>
          <Button
            key="silence"
            plain
            hotkey="3"
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'silence' })}
          >
            Silence for this session
          </Button>
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
