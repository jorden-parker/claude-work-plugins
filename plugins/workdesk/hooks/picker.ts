import type { EngineInterface, PromptAutocompleteInput, PromptAutocompleteSuggestion, ToolCallInput } from 'claude-code'

import { parseListedDocuments, type ListedDocument } from './atoms'
import {
  ARCHIVING_COMMAND_PATTERN,
  BUILD_VERIFIER_AGENT,
  CHECKING_OR_SAVING_COMMAND_PATTERN,
  COMMANDS_WITH_WORDS,
  DOCUMENT_PATH_PATTERN,
  EXIT_CODE_WHEN_NOT_A_KIND,
  EXPLORE_AGENT,
  FILE_CHANGING_TOOLS,
  FOCUSED_VERIFIER_AGENT,
  MAX_PICKER_ROWS,
  OPENED_LINE_PATTERN,
  OPENING_COMMAND_PATTERN,
  PICKER_PANE,
  PLAN_DRAFT_PATH_PATTERN,
  PLAN_READER_AGENT,
  PLAN_SCOUT_AGENT,
  PLAN_UPDATER_AGENT,
  UI_CRITIC_AGENT,
  RECORD_KEEPING_COMMAND_PATTERN,
  SAVING_COMMAND_PATTERN,
  TICKING_COMMAND_PATTERN,
} from './constants'

export const describeSavedAt = (documentId: string): string =>
  `${documentId.slice(0, 10)} ${documentId.slice(11, 13)}:${documentId.slice(13, 15)}`

export async function listSavedDocuments($: EngineInterface, ...onlyOfKind: string[]): Promise<ListedDocument[]> {
  const listed = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'list', '--fast', ...onlyOfKind])

  return listed.exitCode === 0 ? parseListedDocuments(listed.stdout) : []
}

export const idsNamedIn = (text: string, pattern: RegExp): string[] =>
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

export const documentsOpenedBy = (e: ToolCallInput, output: string): string[] => {
  const pathOrCommand = pathOrCommandOf(e)

  if (e.tool === 'Bash' && ARCHIVING_COMMAND_PATTERN.test(pathOrCommand)) {
    return []
  }

  return [
    ...idsNamedIn(pathOrCommand, DOCUMENT_PATH_PATTERN),
    ...(e.tool === 'Bash' && OPENING_COMMAND_PATTERN.test(pathOrCommand) ? idsNamedIn(output, OPENED_LINE_PATTERN) : []),
  ]
}

export const isDocumentEdited = (e: ToolCallInput): boolean =>
  FILE_CHANGING_TOOLS.includes(e.tool) && idsNamedIn(pathOrCommandOf(e), DOCUMENT_PATH_PATTERN).length > 0

export const isSaveCommand = (e: ToolCallInput): boolean =>
  e.tool === 'Bash' && SAVING_COMMAND_PATTERN.test(pathOrCommandOf(e))

export const isSaveOrCheckCommand = (e: ToolCallInput): boolean =>
  e.tool === 'Bash' && CHECKING_OR_SAVING_COMMAND_PATTERN.test(pathOrCommandOf(e))

export const isTickCommand = (e: ToolCallInput): boolean =>
  e.tool === 'Bash' && TICKING_COMMAND_PATTERN.test(pathOrCommandOf(e))

export const editedDocumentIdsOf = (e: ToolCallInput, output: string): string[] => {
  const pathOrCommand = pathOrCommandOf(e)
  return [
    ...new Set([
      ...idsNamedIn(pathOrCommand, DOCUMENT_PATH_PATTERN),
      ...(isTickCommand(e) ? idsNamedIn(output, OPENED_LINE_PATTERN) : []),
    ]),
  ]
}

const isRecordKeepingBash = (command: string): boolean => {
  const head = command.split('<<')[0] ?? ''
  const segments = head
    .split(/&&|\|\||;|\||\r?\n/)
    .map(segment => segment.trim())
    .filter(Boolean)

  return segments.length > 0 && segments.every(segment => RECORD_KEEPING_COMMAND_PATTERN.test(segment))
}

const READ_ONLY_SUBAGENT_TYPES = new Set([
  PLAN_READER_AGENT,
  PLAN_SCOUT_AGENT,
  BUILD_VERIFIER_AGENT,
  FOCUSED_VERIFIER_AGENT,
  UI_CRITIC_AGENT,
  PLAN_UPDATER_AGENT,
  EXPLORE_AGENT,
])

export const isWork = (e: ToolCallInput, isReadOnly: boolean): boolean =>
  e.tool === 'Bash'
    ? !isReadOnly && !isRecordKeepingBash(e.command)
    : e.tool === 'Agent'
      ? !isReadOnly && !READ_ONLY_SUBAGENT_TYPES.has(e.subagent_type ?? '')
      : FILE_CHANGING_TOOLS.includes(e.tool) &&
        idsNamedIn(pathOrCommandOf(e), DOCUMENT_PATH_PATTERN).length === 0 &&
        !((e.tool === 'Write' || e.tool === 'Edit') && PLAN_DRAFT_PATH_PATTERN.test(e.file_path))

export const hasItemsLeft = (progress: string): boolean => {
  const [done, total] = progress.split('/')

  return done !== total
}

export async function isReadOnlyPlanAgent($: EngineInterface, agentId: string | undefined): Promise<boolean> {
  return (
    agentId !== undefined &&
    (await $.agent.list().catch(() => [])).some(
      ({ id, type }) =>
        id === agentId &&
        (type === PLAN_READER_AGENT ||
          type === PLAN_SCOUT_AGENT ||
          type === BUILD_VERIFIER_AGENT ||
          type === FOCUSED_VERIFIER_AGENT ||
          type === UI_CRITIC_AGENT),
    )
  )
}

export const askToTick = (documents: ListedDocument[]): string =>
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

const CHECKLIST_KINDS = new Set(['handoff', 'plan', 'log'])

export async function loadAsReference($: EngineInterface, reference: string): Promise<string[]> {
  const [kind = '', idPart = ''] = reference.slice(1).split(':')
  const shown = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'show', kind, idPart])

  if (shown.exitCode === EXIT_CODE_WHEN_NOT_A_KIND) {
    return []
  }

  if (shown.exitCode !== 0) {
    return [`${reference} could not be loaded. Tell the user what the workdesk command said:\n${shown.stderr}`]
  }

  const hasChecklist = /- \[[ xX]\] /.test(shown.stdout) || CHECKLIST_KINDS.has(kind)
  const wrapper = hasChecklist
    ? `The user's message names this saved ${kind} as ${reference}. It is reference only: answer from it, and do not pick it up or continue its work unless the user asks. When the user does ask for work that is an item of its checklist, change its \`- [ ]\` to \`- [x]\` in the file as soon as the item is finished and checked, and correct the section that says where the work stands, such as \`## Current state\` in a handoff, so that it agrees with the ticks. It may be older than the repository.`
    : `The user's message names this saved ${kind} as ${reference} (reference only; it may be older than the repository).`

  return [`${wrapper}\n\n${shown.stdout}`]
}

const isFinished = ({ progress }: ListedDocument): boolean => progress !== undefined && !hasItemsLeft(progress)

const unfinishedFirst = (documents: ListedDocument[]): ListedDocument[] => [
  ...documents.filter(document => !isFinished(document)),
  ...documents.filter(isFinished),
]

export type Picked = { id: string } | 'nothing picked' | 'nothing to pick'

export async function pickDocument(
  $: EngineInterface,
  kind: string,
  verb: string,
  setDocuments: (documents: ListedDocument[]) => Promise<void>,
): Promise<Picked> {
  const documents = unfinishedFirst(await listSavedDocuments($, kind))

  if (documents.length < 2) {
    return 'nothing to pick'
  }

  await setDocuments(documents)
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

export const isNamedBy =
  (kindTyped: string, idPartTyped: string | undefined) =>
  (document: ListedDocument): boolean =>
    idPartTyped === undefined
      ? document.kind.startsWith(kindTyped)
      : document.kind === kindTyped && document.id.includes(idPartTyped)

export const wordsToComplete = ({ text, start, token }: PromptAutocompleteInput): PromptAutocompleteSuggestion[] => {
  const typedBefore = text.slice(0, start).trimEnd()
  const typedSoFar = token.toLowerCase()

  return COMMANDS_WITH_WORDS.filter(({ typedAs }) => typedAs.some(name => name === typedBefore)).flatMap(({ words }) =>
    words.filter(word => word.text.startsWith(typedSoFar) && word.text !== typedSoFar),
  )
}
