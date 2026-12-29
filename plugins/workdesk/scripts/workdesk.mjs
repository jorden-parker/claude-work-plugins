#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  IMAGE_CONTENT_TYPES,
  allKinds,
  finishCheckedFile,
  documentProgress,
  findProblemsInFile,
  findReferencedDocument,
  findSavedImage,
  findSavedMainFolder,
  findWarningsInFile,
  isActive,
  isKind,
  knownMultiSegmentProjectNames,
  listDocuments,
  listSavedImages,
  projectDocumentStep,
  readDocument,
  readLayout,
  readStore,
  refreshLayouts,
  renderTemplate,
  resolveProjectName,
  resolveRepoIdentity,
  revisionOf,
  saveDocument,
  setArchived,
  setFrontMatterFields,
  setTaskDone,
  workdeskRootDir,
  splitByProject,
  tidyDocuments,
  verifiedCommitOf,
} from './documents.mjs'
import { describeDocument, describeIndex, pageAddressOf, searchDocuments } from './api.mjs'
import { findSavedPlan, listBuildLessons, recordBuildLesson } from './build-lessons.mjs'
import { buildPacket } from './build-packet.mjs'
import { browserCommand } from './browser.mjs'
import { recordChanges } from './changes.mjs'
import { addClaudeSettings, removeClaudeSettings } from './claude-settings.mjs'
import { collectDay, digestDays, isValidCalendarDay } from './collectors.mjs'
import {
  describeRawFolders,
  keepFilesOfSavedDocuments,
  keepNamedFiles,
  makeRawFolder,
  rawDirNamed,
} from './kept-files.mjs'
import { restoreLostFiles } from './lost-files.mjs'
import { listParked, parkThought } from './park.mjs'
import {
  NO_OWNER,
  belongsToValueOf,
  canBelong,
  createOwnerLookup,
  describeOwner,
  findOwner,
  findOwnersOfNamed,
  findRelatedDocuments,
  setOwner,
} from './owners.mjs'
import { settleDocument } from './moves.mjs'
import {
  createMisplacedCheck,
  kindNamed,
  listUnsorted,
  organise,
  planOrganising,
  rememberAsked,
  rememberPlaces,
  undoOrganising,
} from './organise.mjs'
import { describeApplied, describePlan, describeUndone } from './organise-report.mjs'
import { findName, findPossibleNames, replaceName } from './people.mjs'
import { forgetRemovedFolder, leaveRemovedFolder } from './projects.mjs'
import { auditSpend, readCurrentSessionHealth, summarizeSpend } from './spend.mjs'
import { allocatePlanDraft, withPlanDraft } from './plan-draft.mjs'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const PLUGIN_DIR = join(dirname(SCRIPT_PATH), '..')
const VERSION = JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8')).version
const APP_NAME = 'workdesk'
const IS_PLUGIN_CACHE_COPY = basename(PLUGIN_DIR) === VERSION
const INSTALLED_VERSIONS_DIR = dirname(PLUGIN_DIR)
const MARKETPLACE = basename(dirname(INSTALLED_VERSIONS_DIR))
const LAUNCHER_MARK = 'scripts/workdesk.mjs'
const SERVER_COMMAND_MARK = 'workdesk.mjs serve'
const HOST = '127.0.0.1'
const DEFAULT_PORT = 4747
const HEALTH_TIMEOUT_MS = 1000
const POLL_INTERVAL_MS = 100
const MAX_POLLS = 50
const HOME_PAGE = '/'
const PAGE_PATH_PATTERN = /^\/(?!\/)[A-Za-z0-9._~/?=&%-]*$/
const WEB_DIR = join(PLUGIN_DIR, 'web')
const WEB_FILE_NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/
const INLINE_SCRIPT_PATTERN = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g
const MAX_CHANGE_BODY_BYTES = 1024
const CONTENT_SECURITY_POLICY = "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const SECURITY_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}
const HTML = 'text/html; charset=utf-8'
const PLAIN_TEXT = 'text/plain; charset=utf-8'
const JSON_TYPE = 'application/json; charset=utf-8'
const WEB_FILE_CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': HTML,
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': PLAIN_TEXT,
  '.woff2': 'font/woff2',
}
const COMMAND_GUIDE = [
  { name: 'open', takes: '[page or file]', purpose: 'start the web app if it is not running, and open it in the browser' },
  { name: 'serve', takes: '', purpose: 'run the web app in this terminal' },
  { name: 'stop', takes: '', purpose: 'stop the web app that open started' },
  { name: 'list', takes: '[kind]', purpose: "list this project's documents and the ones that name it as a repository, newest first, then those of every project, such as the other epics and tools (--all: every project, --for <epic or tool>: what belongs to it, --since <day>, --history: replaced and archived ones too, --fast: skip change logs and misplaced files)" },
  { name: 'kinds', takes: '', purpose: 'print every kind of document there is' },
  { name: 'show', takes: '<kind> [id]', purpose: "print this project's newest unfinished document of a kind, or the one whose id contains [id] (--step <N>: focus on step N and its dependencies)" },
  { name: 'search', takes: '<query>', purpose: 'search saved documents by text, title, branch or repository (--kind <kind>, --archived)' },
  { name: 'template', takes: '<layout>', purpose: 'print the layout every document of the kind must follow' },
  { name: 'plan-draft', takes: '--in <folder>', purpose: 'allocate a private temporary plan file path for writing a plan once before saving' },
  { name: 'save', takes: '<layout>', purpose: 'read a document on standard input (or --from-draft <path> for a private plan draft), check its layout, save it with a copy of its images and of the documents it names, and open its page (--replaces <id>: in place of that earlier one, --keep-checkout: with the branch, commit and folder of that earlier one, --for <epic or tool>: as part of that one, --in <folder>: with the project in that folder, --raw-folder <name>: keep the raw document it was made from in that raw folder, --no-open: only save)' },
  { name: 'check', takes: '<layout> <file>', purpose: 'check that a saved file still follows its layout, number its steps, take over a changed title, copy in the images and documents it names, and open its page (--no-open: only check)' },
  { name: 'assign', takes: '<kind> <id> <epic or tool>', purpose: 'say which epic or tool a saved document belongs to, or none' },
  { name: 'mark-verified', takes: '<file> [commit]', purpose: 'record an unfinished verification as pending (--clear) or mark a fully checked plan verified (--revision <revision> to ensure the reviewed plan is unchanged)' },
  { name: 'build-lessons', takes: '[plan file]', purpose: 'show recent escalation and verification lessons from this repository, or record a lesson with record <plan file> <step or review> <from> <to> and why/lesson JSON on standard input' },
  { name: 'build-packet', takes: '<plan file>', purpose: 'prepare bounded independent review evidence from a saved plan and Git (--revision <revision>, --baseline <commit>, check results as JSON on standard input, --fingerprint: compare the review state without writing a packet)' },
  { name: 'browser', takes: '<verify|start|...>', purpose: 'verify or interactively drive a local loopback web app in a sandboxed headless browser' },
  { name: 'park', takes: '[text...]', purpose: 'capture a tangent thought in the Parking Lot without starting a session (--list, --all, --project <name>, --no-project)' },
  { name: 'collect-day', takes: '[YYYY-MM-DD]', purpose: 'collect goals, documents, parked items, git commits and GitHub activity for a day' },
  { name: 'digest-days', takes: '', purpose: 'digest saved day records by goal with weekday gaps (--since <day>, --until <day>)' },
  { name: 'spend', takes: '[document-id]', purpose: 'estimate Claude session spend and cache hit rate (--days <n>, --project <name or path such as . or ./feature>, --top [n], --current [--json], or for one document id)' },
  { name: 'raw', takes: '', purpose: 'list the raw documents dropped in the raw folder of each epic and tool, and what was made from each' },
  { name: 'tidy', takes: '', purpose: 'bring every saved document up to date with the newest layout of its kind, and copy in the documents it names elsewhere' },
  { name: 'organise', takes: '[kind|folder]', purpose: 'list the documents that are in the wrong place or in the folders of an earlier version, and where each belongs, without moving anything (--full: every file; apply --revision <revision>: move them after a backup; undo: put them back; set <file...> <place>: say where files belong; asked <epic or tool> <repository>: do not ask about these again)' },
  { name: 'names', takes: '[name] [words]', purpose: 'list the words in every saved document that may be the name of a person, print where one is, or write other words in its place' },
  { name: 'install', takes: '', purpose: 'put the workdesk command and its shell completions in your home folder, and the automatic handoff settings in Claude Code' },
  { name: 'update', takes: '', purpose: 'update Workdesk to the newest version' },
  { name: 'uninstall', takes: '', purpose: 'remove the workdesk command, its completions and the settings it added to Claude Code, and keep every document' },
  { name: 'completions', takes: '<shell>', purpose: 'print the completions for fish, zsh or bash' },
  { name: 'version', takes: '', purpose: 'print the version' },
  { name: 'help', takes: '', purpose: 'print this' },
]
const COMMANDS_TAKING_FILES = ['save', 'template', 'check']
const COMMANDS_TAKING_A_KIND = ['list', 'show']
const ORGANISE_WORDS = ['apply', 'undo', 'set', 'asked']
const NO_OPEN_FLAG = '--no-open'
const SAVE_OPTIONS = {
  'no-open': { type: 'boolean' },
  replaces: { type: 'string' },
  'keep-checkout': { type: 'boolean' },
  for: { type: 'string' },
  in: { type: 'string' },
  'raw-folder': { type: 'string' },
  'from-draft': { type: 'string' },
}
const SAVE_USAGE = 'save takes a layout, --replaces <id> for the earlier document this one replaces, --keep-checkout with it to keep the branch, commit and folder of that document, --for <epic or tool> for the one it belongs to or --for none, --in <folder> for the repository it belongs to, --raw-folder <name> for the raw folder that keeps the document it was made from, --from-draft <path> for an allocated private plan draft (requires --in), and --no-open.\n'
const LIST_OPTIONS = {
  all: { type: 'boolean', purpose: 'list every project' },
  fast: { type: 'boolean', purpose: 'list without updating change logs or looking for misplaced files' },
  for: { type: 'string', purpose: 'only the documents of this epic or tool, from every project' },
  history: { type: 'boolean', purpose: 'also list the documents that are archived or that a newer one replaces' },
  since: { type: 'string', purpose: 'only documents saved on or after this day, YYYY-MM-DD' },
}
const PARK_OPTIONS = {
  list: { type: 'boolean' },
  all: { type: 'boolean' },
  project: { type: 'string' },
  'no-project': { type: 'boolean' },
}
const PARK_USAGE =
  'park takes a thought to save (with optional --project <name> or --no-project), or --list (with optional --all) to show parked items.\n'
const COLLECT_DAY_USAGE = 'collect-day takes an optional day formatted YYYY-MM-DD.\n'
const DIGEST_DAYS_OPTIONS = {
  since: { type: 'string' },
  until: { type: 'string' },
}
const DIGEST_DAYS_USAGE = 'digest-days takes optional --since <YYYY-MM-DD> and --until <YYYY-MM-DD>.\n'
const SPEND_OPTIONS = {
  days: { type: 'string' },
  project: { type: 'string' },
  top: { type: 'boolean' },
  audit: { type: 'boolean' },
  current: { type: 'boolean' },
  json: { type: 'boolean' },
}
const SPEND_USAGE =
  'spend takes optional --days <number>, --project <name or path such as . or ./feature>, --top [limit], --audit, --current [--json], or an optional document id.\n'
const SHOW_OPTIONS = {
  step: { type: 'string' },
}
const SEARCH_OPTIONS = {
  kind: { type: 'string', purpose: 'only search one kind of document' },
  archived: { type: 'boolean', purpose: 'also search archived documents' },
}
const SEARCH_FLAGS = Object.keys(SEARCH_OPTIONS).map(optionName => `--${optionName}`)
const SEARCH_USAGE = 'search takes a query, optional --kind <kind>, and optional --archived.\n'
const SAFE_KIND_PATTERN = /^[a-z][a-z0-9-]*$/
const MARK_VERIFIED_USAGE = 'mark-verified takes <file> and an optional [commit], --clear or --revision <revision>.\n'
const MARK_VERIFIED_OPTIONS = { clear: { type: 'boolean' }, revision: { type: 'string' } }
const BUILD_PACKET_USAGE = 'build-packet takes <plan file> --revision <revision> --baseline <full commit> and check-result JSON on standard input, or --fingerprint without check evidence.\n'
const BUILD_PACKET_OPTIONS = { revision: { type: 'string' }, baseline: { type: 'string' }, fingerprint: { type: 'boolean' } }
const BUILD_LESSONS_USAGE = 'build-lessons takes an optional plan file, or record <plan file> <step number or review> <from> <to> with why/lesson JSON on standard input.\n'
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/
const MAX_PARK_TEXT_LENGTH = 500
const SAFE_PROJECT_PATTERN = /^[A-Za-z0-9._ -]{1,100}$/
const RAW_USAGE = 'raw takes nothing. It lists the raw folder of every epic and tool.\n'
const EVERY_PROJECT_HEADING = 'For every project:'
const RELATED_HEADING = 'From other repositories of an epic or tool that lists this one:'
const ASSIGN_USAGE = 'assign takes a kind, the id of a saved document, and the epic or tool it belongs to, such as #epic:<id>, or none.\n'
const LIST_FLAGS = Object.keys(LIST_OPTIONS).map(optionName => `--${optionName}`)
const LIST_USAGE =
  'list takes a kind, --all for every project, --for <epic or tool> for the documents that belong to it, --fast to list without updating change logs or looking for misplaced files, --history for the documents that are archived or that a newer one replaces, and --since <YYYY-MM-DD>.\n'
const NAMES_USAGE = 'names takes nothing, a name to look for, or a name and the words to write in its place. Put quotes around each.\n'
const ORGANISE_OPTIONS = {
  full: { type: 'boolean' },
  revision: { type: 'string' },
  certain: { type: 'boolean' },
  kind: { type: 'string' },
  raw: { type: 'boolean' },
}
const ORGANISE_USAGE = `organise takes one of these:
  organise [kind or folder] [--full]
  organise apply [kind or folder] --revision <revision> [--certain]
  organise undo
  organise set <file...> <place> [--kind <kind>] [--raw]
  organise asked <epic or tool> <repository>
A place is project:<repository>, epic:<id>, tool:<id>, personal, raw, leave to keep a file where it is, or ignore for one that is no Workdesk document.
`
const MISPLACED_HEADING = 'In the wrong place, which /workdesk:organise corrects:'
const UNSORTED_HEADING = 'Unsorted, because they do not say what they are. /workdesk:organise sorts them:'
const MAX_PLACES_LISTED = 10
const MAX_SAMPLE_LENGTH = 90
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const DATED_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-/
const SHELLS = ['fish', 'zsh', 'bash']
const USAGE_COMMAND_WIDTH = 24
const USAGE = `Usage: workdesk [command]

With no command, open is run.

${COMMAND_GUIDE.map(({ name, takes, purpose }) => `  ${`${name} ${takes}`.padEnd(USAGE_COMMAND_WIDTH)}${purpose}`).join('\n')}

A layout is the JSON file a plugin ships for one kind of document. A kind is handoff, or the name of a folder in the workdesk folder.
`

const quoteForShell = text => `'${text.replaceAll("'", "'\\''")}'`

const fishConditionAt = (position, commandNames = []) =>
  quoteForShell(
    `test (count (commandline -opc)) -eq ${position}${
      commandNames.length === 0 ? '' : `; and contains -- (commandline -opc)[2] ${commandNames.join(' ')}`
    }`,
  )

const COMPLETIONS_BY_SHELL = {
  fish: [
    `complete -c ${APP_NAME} -f`,
    ...COMMAND_GUIDE.map(
      ({ name, purpose }) => `complete -c ${APP_NAME} -n ${fishConditionAt(1)} -a ${name} -d ${quoteForShell(purpose)}`,
    ),
    `complete -c ${APP_NAME} -n ${fishConditionAt(2, COMMANDS_TAKING_A_KIND)} -a '(${APP_NAME} kinds 2>/dev/null)'`,
    ...Object.entries(LIST_OPTIONS).map(
      ([optionName, { type, purpose }]) =>
        `complete -c ${APP_NAME} -n ${quoteForShell('contains -- (commandline -opc)[2] list')} -l ${optionName}${
          type === 'string' ? ' -x' : ''
        } -d ${quoteForShell(purpose)}`,
    ),
    ...Object.entries(SEARCH_OPTIONS).map(
      ([optionName, { type, purpose }]) =>
        `complete -c ${APP_NAME} -n ${quoteForShell('contains -- (commandline -opc)[2] search')} -l ${optionName}${
          type === 'string' ? ` -x -a '(${APP_NAME} kinds 2>/dev/null)'` : ''
        } -d ${quoteForShell(purpose)}`,
    ),
    `complete -c ${APP_NAME} -n ${fishConditionAt(2, ['organise'])} -F -a '${ORGANISE_WORDS.join(' ')} (${APP_NAME} kinds 2>/dev/null)'`,
    `complete -c ${APP_NAME} -n ${fishConditionAt(2, ['completions'])} -a ${quoteForShell(SHELLS.join(' '))}`,
    `complete -c ${APP_NAME} -n ${fishConditionAt(2, COMMANDS_TAKING_FILES)} -F`,
    `complete -c ${APP_NAME} -n ${fishConditionAt(3, ['check'])} -F`,
  ].join('\n'),
  zsh: `#compdef ${APP_NAME}
local -a workdesk_commands
workdesk_commands=(
${COMMAND_GUIDE.map(({ name, purpose }) => `  ${quoteForShell(`${name}:${purpose}`)}`).join('\n')}
)
if (( CURRENT == 2 )); then
  _describe 'command' workdesk_commands
elif [[ $words[2] == list && $words[CURRENT] == -* ]]; then
  compadd -- ${LIST_FLAGS.join(' ')}
elif [[ $words[2] == search && $words[CURRENT] == -* ]]; then
  compadd -- ${SEARCH_FLAGS.join(' ')}
elif [[ $words[2] == search && $words[CURRENT-1] == --kind ]]; then
  compadd -- \${(f)"$(${APP_NAME} kinds 2>/dev/null)"}
elif (( CURRENT == 3 )); then
  case $words[2] in
    ${COMMANDS_TAKING_A_KIND.join('|')}) compadd -- \${(f)"$(${APP_NAME} kinds 2>/dev/null)"} ;;
    completions) compadd ${SHELLS.join(' ')} ;;
    ${COMMANDS_TAKING_FILES.join('|')}) _files ;;
    organise) compadd ${ORGANISE_WORDS.join(' ')} \${(f)"$(${APP_NAME} kinds 2>/dev/null)"}; _files -/ ;;
  esac
elif (( CURRENT == 4 )) && [[ $words[2] == check ]]; then
  _files
fi`,
  bash: `_${APP_NAME}() {
  local current="\${COMP_WORDS[COMP_CWORD]}"
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=($(compgen -W ${quoteForShell(COMMAND_GUIDE.map(command => command.name).join(' '))} -- "$current"))
    return
  fi
  case "\${COMP_WORDS[1]}" in
    ${COMMANDS_TAKING_FILES.join('|')}) COMPREPLY=($(compgen -f -- "$current")) ;;
    list)
      case "$current" in
        -*) COMPREPLY=($(compgen -W ${quoteForShell(LIST_FLAGS.join(' '))} -- "$current")) ;;
        *) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${APP_NAME} kinds 2>/dev/null)" -- "$current")) ;;
      esac ;;
    show) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${APP_NAME} kinds 2>/dev/null)" -- "$current")) ;;
    search)
      if [ "$COMP_CWORD" -ge 3 ] && [ "\${COMP_WORDS[COMP_CWORD-1]}" = "--kind" ]; then
        COMPREPLY=($(compgen -W "$(${APP_NAME} kinds 2>/dev/null)" -- "$current"))
      else
        case "$current" in
          -*) COMPREPLY=($(compgen -W ${quoteForShell(SEARCH_FLAGS.join(' '))} -- "$current")) ;;
        esac
      fi ;;
    organise) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -d -W "${ORGANISE_WORDS.join(' ')} $(${APP_NAME} kinds 2>/dev/null)" -- "$current")) ;;
    completions) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W ${quoteForShell(SHELLS.join(' '))} -- "$current")) ;;
  esac
}
complete -F _${APP_NAME} ${APP_NAME}`,
}
const LAUNCHER = IS_PLUGIN_CACHE_COPY
  ? `#!/bin/sh
newest_copy=$(ls -d ${quoteForShell(INSTALLED_VERSIONS_DIR)}/*/${LAUNCHER_MARK} 2>/dev/null | sort -V | tail -n 1)
if [ -z "$newest_copy" ]; then
  echo "The Workdesk plugin is no longer installed in Claude Code. Install it there again, or delete $0." >&2
  exit 1
fi
exec node "$newest_copy" "$@"
`
  : `#!/bin/sh
exec node ${quoteForShell(SCRIPT_PATH)} "$@"
`

const configuredPort = () => Number(process.env.WORKDESK_PORT || DEFAULT_PORT)
const baseUrlOf = port => `http://${HOST}:${port}`
const capitalise = word => word.charAt(0).toUpperCase() + word.slice(1)

const exitWith = (exitCode, message) => {
  process.stderr.write(message)
  process.exit(exitCode)
}

const readLayoutOrExit = (commandName, layoutFile) => {
  try {
    return readLayout(layoutFile)
  } catch (failure) {
    return exitWith(
      2,
      `${commandName} needs the layout file of a kind of document. ${
        layoutFile === undefined ? 'None was named' : `${layoutFile} cannot be used: ${failure.message}`
      }.\n`,
    )
  }
}

const listProblems = problems => problems.map(problem => `- ${problem}`).join('\n')

const describeWarnings = (warnings = []) => warnings.map(warning => `Not checked: ${warning}\n`).join('')

const withoutOpenFlag = commandArguments => commandArguments.filter(argument => argument !== NO_OPEN_FLAG)

const describeOpening = (commandArguments, documentFile) => {
  if (commandArguments.includes(NO_OPEN_FLAG)) {
    return ''
  }
  const opened = spawnSync(process.execPath, [SCRIPT_PATH, 'open', documentFile], { encoding: 'utf8' })

  return opened.status === 0
    ? ''
    : `Not opened in the app: ${opened.stderr.trim() || 'the open command failed'}\nThe document is saved. Carry on without the app.\n`
}

const readOptions = (commandArguments, options, usage) => {
  try {
    return parseArgs({ args: commandArguments, options, allowPositionals: true })
  } catch {
    return exitWith(2, usage)
  }
}

const readPluginLayouts = () =>
  listFilesIn(join(PLUGIN_DIR, 'layouts'), name => name.endsWith('.json')).map(readLayout)

const refresh = () => refreshLayouts(readPluginLayouts())

const describeKeptFiles = ({ kept, failed }) =>
  [
    ...kept.map(({ path, copyPath }) => `Kept in Workdesk: ${path} -> ${copyPath}\n`),
    ...failed.map(({ path, reason }) => `Not kept in Workdesk: ${path} (${reason})\n`),
  ].join('')

const describeRawFolder = (layout, documentFile) => {
  const folderDir = makeRawFolder(layout, documentFile)

  return folderDir === undefined ? '' : `Raw folder: ${folderDir}\n`
}

const requireBelonging = layout => {
  if (!canBelong(layout)) {
    exitWith(2, `${capitalise(layout.label.toLowerCase())} documents belong to no epic or tool.\n`)
  }
}

const readOwnerOrExit = written => {
  if (written.trim().toLowerCase() === NO_OWNER) {
    return undefined
  }
  const { owner, problem } = findOwner(written)

  return owner ?? exitWith(1, `${problem}\n`)
}

const readOwnerValueOrExit = written => belongsToValueOf(readOwnerOrExit(written)) ?? NO_OWNER

// Says where the document went, and names an epic or tool that it seems to be part of. It never decides that itself.
const describeBelonging = (layout, document) => {
  if (!canBelong(layout)) {
    return ''
  }
  const documents = listDocuments()
  const owner = createOwnerLookup(documents).ownerOf(document)

  if (owner !== undefined) {
    return `Belongs to: ${describeOwner(owner)}\n`
  }

  return findOwnersOfNamed(document, documents)
    .map(
      ({ target, owner: likelyOwner }) =>
        `Belongs to no epic or tool, but it names #${target.kind}:${target.id}, which belongs to ${describeOwner(likelyOwner)}. If this is the same work, run: workdesk assign ${document.kind} ${document.id} ${belongsToValueOf(likelyOwner)}\n`,
    )
    .join('')
}

const assign = (...assignArguments) => {
  const [kind, idPart, ownerName, ...unexpectedArguments] = assignArguments

  if (!isKind(kind) || !idPart || !ownerName || unexpectedArguments.length > 0) {
    exitWith(2, ASSIGN_USAGE)
  }
  requireBelonging(allKinds()[kind])

  const everywhere = listDocuments({ kind })
  const exact = everywhere.filter(document => document.id === idPart)
  const matching = exact.length > 0 ? exact : everywhere.filter(document => document.id.includes(idPart))

  if (matching.length !== 1) {
    exitWith(
      1,
      matching.length === 0
        ? `No ${kind} has an id containing ${idPart}.\n`
        : `${idPart} matches ${matching.length} documents. Give more of the id:\n${matching.map(({ path }) => `  ${path}\n`).join('')}`,
    )
  }

  const [document] = matching
  const owner = readOwnerOrExit(ownerName)

  setOwner(document, owner)
  settleDocument(document)
  process.stdout.write(
    `#${document.kind}:${document.id} ${owner === undefined ? 'belongs to no epic or tool' : `belongs to ${describeOwner(owner)}`}.\nFile: ${readDocument(document.kind, document.project, document.id).path}\n`,
  )
}

const save = (...saveArguments) => {
  const {
    values: { replaces, 'keep-checkout': isCheckoutKept, for: ownerName, in: projectDir, 'raw-folder': rawFolderName, 'from-draft': draftPath },
    positionals: [layoutFile],
  } = readOptions(saveArguments, SAVE_OPTIONS, SAVE_USAGE)
  const layout = readLayoutOrExit('save', layoutFile)

  if (draftPath !== undefined && (projectDir === undefined || rawFolderName !== undefined ||
    realpathSync(layoutFile) !== realpathSync(join(PLUGIN_DIR, 'layouts', 'plan.json')))) {
    exitWith(2, 'Save a private plan draft with the Workdesk plan layout, --from-draft and --in.\n')
  }

  if (isCheckoutKept && (replaces === undefined || draftPath !== undefined)) {
    exitWith(2, '--keep-checkout needs --replaces <id>, and cannot be used with --from-draft.\n')
  }

  if (projectDir !== undefined) {
    if (statSync(projectDir, { throwIfNoEntry: false })?.isDirectory() !== true) {
      exitWith(2, `--in needs the folder of a repository on this computer. ${projectDir} is not one.\n`)
    }
    process.chdir(projectDir)
    forgetRemovedFolder()
  }
  if (ownerName !== undefined) {
    requireBelonging(layout)
  }
  const perform = draft => {
    if (draft?.completed !== undefined) return { saved: draft.completed, details: '' }
    refresh()
    const belongsTo = ownerName === undefined ? undefined : readOwnerValueOrExit(ownerName)
    const rawDir = rawFolderName === undefined ? undefined : rawDirNamed(rawFolderName)
    const saved = saveDocument(layout, draft === undefined ? readFileSync(0, 'utf8') : draft.markdown, replaces, draft, { isCheckoutKept, belongsTo })
    if (saved.problems.length > 0) return { saved }
    const rawFolderOutput = describeRawFolder(layout, saved.path)
    const keptFiles = keepNamedFiles(layout, saved.path, { rawDir })
    const savedDocument = readDocument(layout.kind, saved.project, saved.id)
    recordChanges(savedDocument)
    if (saved.replacedPath !== undefined) {
      settleDocument(savedDocument)
      saved.replacedPath = readDocument(layout.kind, saved.project, savedDocument.replaces)?.path ?? saved.replacedPath
    }
    draft?.complete(saved)
    return { saved, details: `${describeBelonging(layout, savedDocument)}${describeKeptFiles(keptFiles)}${rawFolderOutput}` }
  }
  let result
  if (draftPath === undefined) {
    result = perform()
  } else {
    try {
      result = withPlanDraft(draftPath, projectDir, replaces, perform)
    } catch (error) {
      exitWith(1, `Could not save the plan draft: ${error.message}\n`)
    }
  }
  const { saved, details } = result

  if (saved.problems.length > 0) {
    exitWith(
      1,
      `${capitalise(layout.kind)} rejected, nothing was saved. Fix these and save again:\n${listProblems(
        saved.problems,
      )}\n\nEvery ${layout.kind} must follow this layout:\n\n${renderTemplate(layout)}`,
    )
  }

  process.stdout.write(
    `Saved ${layout.kind}: ${saved.path}\n${saved.replacedPath === undefined ? '' : `Replaces: ${saved.replacedPath}\n`}Page: ${baseUrlOf(configuredPort())}/doc/${layout.kind}/${saved.project}/${saved.id}\n${describeWarnings(saved.warnings)}${details}${describeOpening(saveArguments, saved.path)}`,
  )
}

const planDraft = (...args) => {
  const { values: { in: checkout }, positionals } = readOptions(args, { in: { type: 'string' } }, 'plan-draft takes --in <absolute checkout directory>.\n')
  if (checkout === undefined || positionals.length > 0) exitWith(2, 'plan-draft takes --in <absolute checkout directory>.\n')
  try {
    process.stdout.write(`Draft: ${allocatePlanDraft(checkout)}\n`)
  } catch (error) {
    exitWith(1, `Could not allocate a private plan draft: ${error.message}\n`)
  }
}

const printTemplate = layoutFile => {
  process.stdout.write(renderTemplate(readLayoutOrExit('template', layoutFile)))
}

const findDocumentForFile = (kind, documentFile) => {
  const realPath = realpathSync(documentFile)

  return listDocuments({ kind }).find(listed => realpathSync(listed.path) === realPath)
}

const check = (...checkArguments) => {
  const [layoutFile, documentFile] = withoutOpenFlag(checkArguments)
  const layout = readLayoutOrExit('check', layoutFile)

  if (documentFile === undefined || !existsSync(documentFile)) {
    exitWith(2, `check needs a saved file to check. ${documentFile ?? 'None was named'} is not one.\n`)
  }

  const problems = findProblemsInFile(layout, documentFile)

  if (problems.length > 0) {
    exitWith(
      1,
      `${documentFile} does not follow the ${layout.kind} layout. Fix these in the file:\n${listProblems(problems)}\n`,
    )
  }
  const warnings = findWarningsInFile(layout, documentFile)

  finishCheckedFile(layout, documentFile)
  const rawFolderOutput = describeRawFolder(layout, documentFile)
  const keptFiles = keepNamedFiles(layout, documentFile)
  const checkedDocument = findDocumentForFile(layout.kind, documentFile)

  if (checkedDocument !== undefined) {
    recordChanges(checkedDocument)
  }

  process.stdout.write(`${documentFile} follows the ${layout.kind} layout.\n${describeWarnings(warnings)}${describeKeptFiles(keptFiles)}${rawFolderOutput}${describeOpening(checkArguments, documentFile)}`)
}

const listFilesIn = (folderDir, isWanted = () => true) =>
  existsSync(folderDir) ? readdirSync(folderDir).filter(isWanted).map(name => join(folderDir, name)) : []

// The plugin's own layouts, and those that another plugin's documents were saved with.
const findLayoutsToTidy = () => {
  const pluginLayouts = readPluginLayouts()
  const pluginKinds = new Set(pluginLayouts.map(layout => layout.kind))
  const otherLayouts = Object.entries(allKinds())
    .filter(([kind, layout]) => !pluginKinds.has(kind) && layout.sections !== undefined)
    .map(([, layout]) => layout)

  return [...pluginLayouts, ...otherLayouts]
}

const keepFilesOfSaved = () => {
  const layouts = readPluginLayouts()
  const results = [...restoreLostFiles(layouts), ...keepFilesOfSavedDocuments(layouts)]

  process.stdout.write(
    results
      .filter(({ kept, failed }) => kept.length + failed.length > 0)
      .map(result => `${result.path}\n${describeKeptFiles(result).replace(/^/gm, '  ').trimEnd()}\n`)
      .join(''),
  )
}

const describeMadeFrom = documents =>
  documents.length === 0 ? '' : `  (${documents.map(({ kind, id }) => `#${kind}:${id}`).join(', ')})`

const printRawFolders = (...rawArguments) => {
  if (rawArguments.length > 0) {
    exitWith(2, RAW_USAGE)
  }
  refresh()
  keepFilesOfSaved()

  const { folders, missing } = describeRawFolders(readPluginLayouts(), resolveProjectName())

  process.stdout.write(
    folders
      .map(({ folderDir, owner, files }) => {
        const name = owner === undefined ? 'Raw folder for everything else' : `Raw folder of ${owner.title}, #${owner.kind}:${owner.id}`
        const lines = files.map(({ state, path, documents }) => `  ${state}  ${path}${describeMadeFrom(documents)}\n`)

        return `${name}: ${folderDir}\n${lines.length === 0 ? '  empty\n' : lines.join('')}`
      })
      .join(''),
  )
  if (missing.length > 0) {
    process.stdout.write(
      `Files that are no longer where a document says:\n${missing
        .map(({ path, document }) => `  missing  ${path}${describeMadeFrom([document])}\n`)
        .join('')}`,
    )
  }
}

// Indented, because the picker takes every line that starts with a kind for a document to open.
const describePlaces = (heading, paths) => {
  const left = paths.length - MAX_PLACES_LISTED

  return paths.length === 0
    ? ''
    : `${heading}\n${listPaths(paths.slice(0, MAX_PLACES_LISTED))}${left > 0 ? `  and ${left} more\n` : ''}`
}

const organiseCommand = (...organiseArguments) => {
  const {
    values: { full: isFull = false, revision, certain: isOnlyCertain = false, kind, raw: isRaw = false },
    positionals,
  } = readOptions(organiseArguments, ORGANISE_OPTIONS, ORGANISE_USAGE)
  const word = ORGANISE_WORDS.includes(positionals[0]) ? positionals[0] : undefined
  const rest = word === undefined ? positionals : positionals.slice(1)
  const isApplying = word === 'apply'
  const isListing = word === undefined
  const isUsedWrongly =
    isApplying !== (revision !== undefined) ||
    (isOnlyCertain && !isApplying) ||
    (isFull && !isListing) ||
    ((kind !== undefined || isRaw) && word !== 'set') ||
    (word === 'undo' && rest.length > 0) ||
    (word === 'set' && rest.length < 2) ||
    (word === 'asked' && rest.length !== 2) ||
    ((isListing || isApplying) && rest.length > 1)

  if (isUsedWrongly) {
    exitWith(2, ORGANISE_USAGE)
  }
  refresh()

  if (word === 'set') {
    const { problem, place, paths } = rememberPlaces(rest.slice(0, -1), rest.at(-1), { kind, isRaw })

    if (problem !== undefined) {
      exitWith(1, `${problem}\n`)
    }
    process.stdout.write(`Remembered ${place} for:\n${listPaths(paths)}Nothing was moved. workdesk organise lists what moves now.\n`)
    return
  }
  if (word === 'asked') {
    const { problem, owner } = rememberAsked(...rest)

    if (problem !== undefined) {
      exitWith(1, `${problem}\n`)
    }
    process.stdout.write(`The documents of ${rest[1]} are not asked about again for ${describeOwner(owner)}.\n`)
    return
  }
  if (word === 'undo') {
    const undone = undoOrganising()

    if (undone.problem !== undefined) {
      exitWith(1, `${undone.problem}\n`)
    }
    process.stdout.write(describeUndone(undone))
    process.exitCode = undone.failed.length > 0 ? 1 : 0
    return
  }

  const scope = readScopeOrExit(rest[0])

  if (isListing) {
    process.stdout.write(
      describePlan(planOrganising(scope), { isFull, scope: rest.length === 0 ? '' : ` ${quoteForShell(scope.folder ?? scope.kind)}` }),
    )
    return
  }
  const applied = organise({ ...scope, revision, isOnlyCertain })

  if (applied.problem !== undefined) {
    exitWith(1, `${applied.problem}\n`)
  }
  process.stdout.write(describeApplied(applied))
  process.exitCode = applied.failed.length > 0 ? 1 : 0
}

const readScopeOrExit = written => {
  if (written === undefined) {
    return {}
  }
  const kind = kindNamed(written)

  if (kind !== undefined) {
    return { kind }
  }
  const folder = resolve(written.replace(/^~(?=\/|$)/, homedir()))

  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
    exitWith(2, `${written} is not a kind of document or a folder.\n${ORGANISE_USAGE}`)
  }
  const ownDirs = [workdeskRootDir(), ...Object.values(allKinds()).flatMap(details => details.legacyDirs())]

  if (ownDirs.some(dir => folder === dir || folder.startsWith(`${dir}/`))) {
    exitWith(2, `${folder} is part of Workdesk already. Run workdesk organise without a folder, or with a kind.\n`)
  }

  return { folder }
}

const tidy = () => {
  refresh()
  keepFilesOfSaved()

  const store = readStore()
  const allDocs = listDocuments({ store })
  const projectNames = knownMultiSegmentProjectNames(allDocs)
  const results = findLayoutsToTidy().flatMap(layout => tidyDocuments(layout, { projectNames, documents: allDocs }))
  const changed = results.filter(result => result.isChanged)
  const broken = results.filter(result => result.problems.length > 0)

  if (changed.length > 0) {
    process.stdout.write(`Tidied ${changed.length} document${changed.length === 1 ? '' : 's'}:\n${listPaths(changed.map(result => result.path))}`)
  }
  const { isMisplaced } = createMisplacedCheck(allDocs)

  process.stdout.write(
    `${describePlaces(MISPLACED_HEADING, allDocs.filter(isMisplaced).map(({ path }) => path))}${describePlaces(
      UNSORTED_HEADING,
      listUnsorted(store).map(({ path }) => path),
    )}`,
  )
  if (broken.length > 0) {
    exitWith(
      1,
      `These do not follow their layout yet. Fix them by hand:\n${broken
        .map(result => `${result.path}\n${result.problems.map(problem => `  - ${problem}`).join('\n')}\n`)
        .join('')}`,
    )
  }
  if (changed.length === 0) {
    process.stdout.write('Every document already follows its layout.\n')
  }
}

const listPlaces = places => places.map(({ path, lineNumber, line }) => `${path}:${lineNumber}: ${line.trim()}\n`).join('')

const sampleOf = (line, name) => {
  const text = line.trim()
  const start = Math.max(0, text.indexOf(name) - MAX_SAMPLE_LENGTH / 2)

  return text.slice(start, start + MAX_SAMPLE_LENGTH)
}

const names = (...namesArguments) => {
  const [name, words, ...unexpectedArguments] = namesArguments.map(argument => argument.trim())

  if (unexpectedArguments.length > 0 || name === '' || words === '') {
    exitWith(2, NAMES_USAGE)
  }
  refresh()

  const layouts = readPluginLayouts()

  if (name === undefined) {
    listDocuments().forEach(recordChanges)

    const possibleNames = findPossibleNames(layouts)

    process.stdout.write(
      possibleNames.length === 0
        ? 'No saved document holds a word that may be a name.\n'
        : possibleNames.map(({ name: found, count, line }) => `${found}  (${count})  ${sampleOf(line, found)}\n`).join(''),
    )
    return
  }
  if (words === undefined) {
    process.stdout.write(listPlaces(findName(layouts, name)) || `No saved document names ${name}.\n`)
    return
  }

  const { changed, left, namedInFileName } = replaceName(layouts, name, words)

  process.stdout.write(
    [
      changed.length === 0 ? `Nothing was changed.\n` : `Changed:\n${listPlaces(changed)}`,
      left.length === 0 ? '' : `Left as written, in code, in a link or where it may be an ordinary word:\n${listPlaces(left)}`,
      namedInFileName.length === 0
        ? ''
        : `Still in the name of a file, which links to it use:\n${namedInFileName.map(path => `${path}\n`).join('')}`,
    ].join(''),
  )
}

const printKinds = () => {
  process.stdout.write(
    Object.keys(allKinds())
      .map(kind => `${kind}\n`)
      .join(''),
  )
}

const pickNewestUnfinished = documents => {
  const kinds = allKinds()
  const isUnfinished = document => {
    const progress = documentProgress(document, kinds)

    return isActive(document) && (progress === undefined || progress.done < progress.total)
  }

  return [documents.find(isUnfinished) ?? documents.find(isActive)].filter(document => document !== undefined)
}

const show = (...showArguments) => {
  const showUsage = `show takes a kind (${Object.keys(allKinds()).join(', ')}), then part of an id to pick one that is not the newest, and optional --step <N>.\n`
  const {
    values: { step: stepOption },
    positionals: [kind, idPart = '', ...unexpectedArguments],
  } = readOptions(showArguments, SHOW_OPTIONS, showUsage)

  refresh()

  if (!isKind(kind) || unexpectedArguments.length > 0) {
    exitWith(2, showUsage)
  }

  let stepNumber
  if (stepOption !== undefined) {
    const trimmedStep = stepOption.trim()

    if (!POSITIVE_INT_PATTERN.test(trimmedStep)) {
      exitWith(2, '--step takes a positive integer.\n')
    }
    stepNumber = Number(trimmedStep)
  }

  const project = resolveProjectName()
  const ofProject = listDocuments({ kind, project })
  const elsewhere = ofProject.some(document => document.id.includes(idPart))
    ? undefined
    : findReferencedDocument(kind, project, idPart)
  const documents = elsewhere === undefined ? ofProject : listDocuments({ kind, project: elsewhere.project })
  const namedExactly = documents.filter(document => document.id === idPart)
  const { ofProject: ownDocuments, ofEveryProject } = splitByProject(documents, project)
  const matching = idPart === '' ? pickNewestUnfinished([...ownDocuments, ...ofEveryProject]) : namedExactly.length === 1 ? namedExactly : documents.filter(document => document.id.includes(idPart))

  if (documents.length === 0) {
    exitWith(1, `No ${kind} is saved for ${project}.\n`)
  }
  if (matching.length === 0 && idPart === '') {
    exitWith(1, `Every ${kind} of ${project} is archived. workdesk list ${kind} --history prints them, and the web app can restore one.\n`)
  }
  if (matching.length === 0) {
    exitWith(1, `No ${kind} of ${project} has an id containing ${idPart}. The list command prints the files.\n`)
  }
  if (matching.length > 1) {
    exitWith(
      1,
      `${idPart} matches ${matching.length} ${kind}s. Give more of the id:\n${matching.map(document => `  ${document.id}\n`).join('')}`,
    )
  }

  const [document] = matching
  const { path, replacedBy, isArchived, fields } = document
  const everywhere = listDocuments()
  const owner = createOwnerLookup(everywhere).ownerOf(document)
  const kinds = allKinds()
  const { isMisplaced, pathOf } = createMisplacedCheck(everywhere, kinds)
  const misplacedLine = isMisplaced(document)
    ? `Misplaced: this belongs at ${pathOf(document)}. Type /workdesk:organise to move it.\n`
    : ''
  const fileText = readFileSync(path, 'utf8')
  let bodyToPrint = fileText

  if (stepNumber !== undefined) {
    const projected = projectDocumentStep(fileText, kinds[kind], document, stepNumber)

    if (projected.error !== undefined) {
      exitWith(2, `${projected.error}\n`)
    }
    bodyToPrint = projected.text
  }

  const imagePaths = new Set(
    document.sections.flatMap(section => listSavedImages(document, section.body)).map(image => image.path),
  )
  const currentRepo = fields.repo === undefined ? undefined : resolveRepoIdentity()
  const repoMismatch =
    fields.repo !== undefined && fields.repo !== currentRepo
      ? `Repo mismatch: saved in ${fields.repo}, current checkout is ${currentRepo}\n`
      : ''
  const progress = kind === 'plan' ? documentProgress(document, kinds) : undefined
  const verifiedCommit = verifiedCommitOf(document)
  const verificationLine =
    progress !== undefined && progress.done === progress.total && progress.total > 0
      ? verifiedCommit
        ? `Verified: ${verifiedCommit}\n`
        : 'Verification: pending\n'
      : ''
  const revisionLine = kind === 'plan' ? `Revision: ${createHash('sha256').update(fileText).digest('hex').slice(0, 16)}\n` : ''

  process.stdout.write(
    `File: ${path}\n${misplacedLine}${replacedBy === undefined ? '' : `Replaced by: #${kind}:${replacedBy}\n`}${isArchived ? `Archived: ${fields.archived}\n` : ''}${owner === undefined ? '' : `Belongs to: ${describeOwner(owner)}\n`}${fields.repo === undefined ? '' : `Repo: ${fields.repo}\n`}${repoMismatch}${verificationLine}${revisionLine}${[...imagePaths].map(imagePath => `Image: ${imagePath}\n`).join('')}\n${bodyToPrint}`,
  )
}

const searchCommand = (...searchArguments) => {
  const {
    values: { kind, archived = false },
    positionals,
  } = readOptions(searchArguments, SEARCH_OPTIONS, SEARCH_USAGE)
  const query = positionals.join(' ').trim()

  if (query === '' || (kind !== undefined && !SAFE_KIND_PATTERN.test(kind))) {
    exitWith(2, SEARCH_USAGE)
  }

  refresh()

  if (kind !== undefined && !isKind(kind)) {
    process.stdout.write(`No documents match "${query}".\n`)
    return
  }

  const { results } = searchDocuments(query, { includeArchived: archived, kind })

  process.stdout.write(
    results.length === 0
      ? `No documents match "${query}".\n`
      : results.map(result => `#${result.kind}:${result.id}  ${result.title}  — ${result.snippet}\n`).join(''),
  )
}

const list = (...listArguments) => {
  const {
    values: { all: isAll = false, for: ownerName, fast: isFast = false, history: isWithHistory = false, since },
    positionals: [kind, ...unexpectedArguments],
  } = readOptions(listArguments, LIST_OPTIONS, LIST_USAGE)

  if (!isFast) {
    refresh()
  }

  if (unexpectedArguments.length > 0 || (since !== undefined && !DAY_PATTERN.test(since))) {
    exitWith(2, LIST_USAGE)
  }
  if (kind !== undefined && !isKind(kind)) {
    exitWith(2, `list takes one of: ${Object.keys(allKinds()).join(', ')}.\n`)
  }

  const kinds = allKinds()
  const isEveryProject = isAll || ownerName !== undefined
  const project = isEveryProject ? undefined : resolveProjectName()
  const store = readStore(kinds)
  const everywhere = listDocuments({ store })
  const wantedOwner = ownerName === undefined ? undefined : readOwnerOrExit(ownerName)
  const { ownerOf } = createOwnerLookup(everywhere)
  const saved = listDocuments({ kind, project, store }).filter(
    document => ownerName === undefined || ownerOf(document)?.path === wantedOwner?.path,
  )
  if (!isFast) {
    saved.forEach(recordChanges)
  }
  const isWanted = document =>
    (isWithHistory || isActive(document)) &&
    (since === undefined || (DATED_ID_PATTERN.test(document.id) && document.id >= since))
  const documents = saved.filter(isWanted)
  const related =
    project === undefined
      ? []
      : findRelatedDocuments(project, new Set(saved.map(({ path }) => path)), kind, everywhere).filter(isWanted)

  const describeListed = document => {
    const progress = documentProgress(document, kinds)

    return `${document.kind}  ${document.path}  ${document.title}${
      progress === undefined ? '' : `  [${progress.done}/${progress.total}]`
    }${document.replacedBy === undefined ? '' : `  (replaced by ${document.replacedBy})`}${document.isArchived ? '  (archived)' : ''}\n`
  }
  const { ofProject, ofEveryProject } =
    project === undefined ? { ofProject: documents, ofEveryProject: [] } : splitByProject(documents, project)

  process.stdout.write(
    documents.length + related.length === 0
      ? `No documents saved${project === undefined ? '' : ` for ${project}`}${since === undefined ? '' : ` since ${since}`}.\n`
      : [
          ...ofProject.map(describeListed),
          ...(related.length === 0 ? [] : [`${RELATED_HEADING}\n`]),
          ...related.map(describeListed),
          ...(ofEveryProject.length === 0 ? [] : [`${EVERY_PROJECT_HEADING}\n`]),
          ...ofEveryProject.map(describeListed),
        ].join(''),
  )
  // The typeahead asks for the list while the user types, and has no use for these.
  if (!isFast) {
    const { isMisplaced } = createMisplacedCheck(everywhere, kinds)
    const unsorted =
      ownerName === undefined && since === undefined
        ? listUnsorted(store).filter(({ folderKind }) => kind === undefined || folderKind === kind)
        : []

    process.stdout.write(
      `${describePlaces(MISPLACED_HEADING, [...documents, ...related].filter(isMisplaced).map(({ path }) => path))}${describePlaces(
        UNSORTED_HEADING,
        unsorted.map(({ path }) => path),
      )}`,
    )
  }
}

const park = (...parkArguments) => {
  const {
    values: { list: isList = false, all: isAll = false, project: projectOption, 'no-project': noProject = false },
    positionals,
  } = readOptions(parkArguments, PARK_OPTIONS, PARK_USAGE)

  if (isList || positionals.length === 0) {
    const items = listParked({ includeDone: isAll })

    process.stdout.write(
      items.length === 0
        ? 'Parking lot is empty.\n'
        : items.map(({ text, isDone }) => `- [${isDone ? 'x' : ' '}] ${text}\n`).join(''),
    )
    return
  }

  const text = positionals.join(' ').trim()

  if (text === '') {
    exitWith(2, PARK_USAGE)
  }

  const project = noProject
    ? undefined
    : projectOption !== undefined
      ? projectOption.trim() || undefined
      : resolveProjectName()

  try {
    const parked = parkThought(text, { project })

    process.stdout.write(`Parked: ${parked.item}\nFile: ${parked.path}\n`)
  } catch (error) {
    exitWith(2, `${error.message}\n`)
  }
}

const collectDayCommand = (...collectArguments) => {
  if (collectArguments.length > 1) {
    exitWith(2, COLLECT_DAY_USAGE)
  }

  const [day] = collectArguments

  if (day !== undefined && !isValidCalendarDay(day)) {
    exitWith(2, COLLECT_DAY_USAGE)
  }

  process.stdout.write(collectDay(day))
}

const digestDaysCommand = (...digestArguments) => {
  const {
    values: { since, until },
    positionals,
  } = readOptions(digestArguments, DIGEST_DAYS_OPTIONS, DIGEST_DAYS_USAGE)

  if (
    positionals.length > 0 ||
    (since !== undefined && !isValidCalendarDay(since)) ||
    (until !== undefined && !isValidCalendarDay(until))
  ) {
    exitWith(2, DIGEST_DAYS_USAGE)
  }

  process.stdout.write(digestDays({ since, until }))
}

const formatUsd = value => (value >= 0.01 || value === 0 ? value.toFixed(2) : value.toFixed(4))

const extractSpendTopLimit = spendArguments => {
  const normalizedArgs = []
  let topLimit

  for (let index = 0; index < spendArguments.length; index += 1) {
    const arg = spendArguments[index]

    if (arg === '--top') {
      normalizedArgs.push(arg)
      const next = spendArguments[index + 1]

      if (next !== undefined && !next.startsWith('-') && /^\d+$/.test(next)) {
        topLimit = Number(next)
        index += 1
      }
      continue
    }

    if (arg.startsWith('--top=')) {
      const rawLimit = arg.slice('--top='.length)

      if (!/^\d+$/.test(rawLimit)) {
        exitWith(2, SPEND_USAGE)
      }
      topLimit = Number(rawLimit)
      normalizedArgs.push('--top')
      continue
    }

    normalizedArgs.push(arg)
  }

  return { normalizedArgs, topLimit }
}

const spendCommand = (...spendArguments) => {
  const { normalizedArgs, topLimit } = extractSpendTopLimit(spendArguments)
  const {
    values: { days: daysOption, project, top, audit, current, json },
    positionals,
  } = readOptions(normalizedArgs, SPEND_OPTIONS, SPEND_USAGE)

  const isTop = Boolean(top || audit)

  if (
    (isTop && current) ||
    (project !== undefined && (current || project.trim() === '')) ||
    (json && !current) ||
    ((isTop || current) && positionals.length > 0) ||
    (!isTop && !current && positionals.length > 1) ||
    (topLimit !== undefined && (!Number.isInteger(topLimit) || topLimit <= 0))
  ) {
    exitWith(2, SPEND_USAGE)
  }

  const days = daysOption === undefined ? 7 : Number(daysOption)
  const projectLabel = project === undefined ? '' : `, project ${project}`

  if (!Number.isFinite(days) || days <= 0) {
    exitWith(2, SPEND_USAGE)
  }

  if (current) {
    const health = readCurrentSessionHealth({ cwd: process.cwd() })

    if (json) {
      process.stdout.write(`${JSON.stringify(health ?? null)}\n`)
      return
    }

    if (health === undefined) {
      process.stdout.write('No active session found for this folder.\n')
      return
    }

    const ctxK = Math.round(health.contextTokens / 1000)
    const modelLabel = health.model ?? 'unknown'
    process.stdout.write(
      `Current session ${health.sessionId}: ${ctxK}k ctx (${health.contextTokens} tokens), $${formatUsd(health.totalUsd)}, ${health.turns} turn${health.turns === 1 ? '' : 's'}, ${modelLabel}\n`,
    )
    return
  }

  if (isTop) {
    const limit = topLimit ?? 10
    const report = auditSpend({ days, limit, project })
    const cachePct = (report.cacheHitRate * 100).toFixed(1)
    const models = [...Object.entries(report.byModel)]
      .sort((a, b) => b[1].usd - a[1].usd)
      .map(([model, entry]) => `${model} $${formatUsd(entry.usd)}`)
      .join(', ')
    const buckets = report.byBucket
    const bucketsLine =
      `Buckets: cacheRead $${formatUsd(buckets.cacheRead)}, cacheWrite1h $${formatUsd(buckets.cacheWrite1h)}, ` +
      `cacheWrite5m $${formatUsd(buckets.cacheWrite5m)}, output $${formatUsd(buckets.output)}, input $${formatUsd(buckets.input)}` +
      (buckets.webSearch === undefined ? '' : `, web search $${formatUsd(buckets.webSearch)}`)
    const highlights = []

    if (report.over200kTurns > 0) {
      highlights.push(`Over 200k context turns: ${report.over200kTurns} ($${formatUsd(report.over200kUsd)})`)
    }
    if (report.idleRewriteCount > 0) {
      highlights.push(`Idle >5m cache rewrites: ${report.idleRewriteCount} ($${formatUsd(report.idleRewriteUsd)})`)
    }
    if (report.subagentSessions > 0) {
      highlights.push(
        `Subagents: ${report.subagentSessions} session${report.subagentSessions === 1 ? '' : 's'} ($${formatUsd(report.subagentUsd)})`,
      )
    }
    if (report.unpricedTokens > 0) {
      const unpricedModels = report.unpricedModels.join(', ')
      highlights.push(`Unpriced tokens: ${report.unpricedTokens}${unpricedModels === '' ? '' : ` (${unpricedModels})`}`)
    }

    const topSessionLines =
      report.topSessions.length === 0
        ? []
        : [
            'Top sessions:',
            ...report.topSessions.map(session => {
              const ctxK = Math.round(session.maxContextTokens / 1000)
              const kind = session.isSubagent ? 'SUB ' : 'MAIN'
              const modelsText = session.models.join(', ')

              return `  $${formatUsd(session.usd).padStart(6)}  ${String(session.turns).padStart(3)} turn${session.turns === 1 ? ' ' : 's'}  max ${ctxK}k ctx  ${kind}  ${session.project}  ${modelsText}`
            }),
          ]

    const tips = []
    const opusUsd = report.byModel.opus?.usd ?? 0

    if (report.totalUsd > 0 && opusUsd / report.totalUsd >= 0.7) {
      tips.push('Tip: Switching default /model to sonnet cuts routine session cost ~2-3x.')
    }
    process.stdout.write(
      [
        `Estimated spend (last ${report.days} day${report.days === 1 ? '' : 's'}${projectLabel}): $${formatUsd(report.totalUsd)} across ${report.sessions} session${report.sessions === 1 ? '' : 's'} (${cachePct}% cache)`,
        ...(report.from === undefined ? [] : [`Window (UTC): ${report.from} – ${report.to}`]),
        ...(models === '' ? [] : [`By model: ${models}`]),
        bucketsLine,
        ...highlights,
        ...topSessionLines,
        ...tips,
      ].join('\n') + '\n',
    )
    return
  }

  const [documentId] = positionals
  const summary = summarizeSpend({ days: daysOption === undefined ? undefined : days, documentId, project })
  const scope = (documentId === undefined ? `last ${summary.days} day${summary.days === 1 ? '' : 's'}` : documentId) + projectLabel
  const models = Object.entries(summary.byModel)
    .map(([model, entry]) => {
      const usd = typeof entry === 'number' ? entry : entry.usd

      return `${model} $${usd.toFixed(4)}`
    })
    .join(', ')
  const unpricedModels = Array.isArray(summary.unpricedModels) ? summary.unpricedModels.join(', ') : ''
  const unpricedLine =
    typeof summary.unpricedTokens === 'number' && summary.unpricedTokens > 0
      ? `Unpriced tokens: ${summary.unpricedTokens}${unpricedModels === '' ? '' : ` (${unpricedModels})`}`
      : undefined

  process.stdout.write(
    [
      `Estimated spend (${scope}): $${summary.totalUsd.toFixed(4)} across ${summary.sessions} session${summary.sessions === 1 ? '' : 's'}`,
      `Cache hit rate: ${(summary.cacheHitRate * 100).toFixed(1)}%`,
      ...(models === '' ? [] : [`By model: ${models}`]),
      ...(unpricedLine === undefined ? [] : [unpricedLine]),
    ].join('\n') + '\n',
  )
}

const markVerified = (...markArguments) => {
  const { values: { clear = false, revision }, positionals: [filePath, commitArg, ...unexpectedArguments] } = readOptions(markArguments, MARK_VERIFIED_OPTIONS, MARK_VERIFIED_USAGE)

  if (
    unexpectedArguments.length > 0 ||
    filePath === undefined || (clear && commitArg !== undefined) ||
    (revision !== undefined && !/^[a-f0-9]{16}$/.test(revision)) ||
    (commitArg !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(commitArg))
  ) {
    exitWith(2, MARK_VERIFIED_USAGE)
  }

  try {
    const saved = findSavedPlan(filePath)
    const { plan } = saved
    const expectedRevision = revision ?? saved.revision
    if (!isActive(plan)) throw new Error('That plan is archived or replaced.')
    if (plan.fields.repo !== undefined && plan.fields.repo !== resolveRepoIdentity()) throw new Error('That plan belongs to a different repository.')
    if (clear) {
      if (plan.fields.verified_commit !== undefined || plan.fields.verified_revision !== undefined) {
        setFrontMatterFields(plan.path, { verified_commit: undefined, verified_revision: undefined }, expectedRevision)
      }
      process.stdout.write('Verification: pending\n')
      return
    }
    const progress = documentProgress(plan)
    if (progress === undefined || progress.done !== progress.total) throw new Error('Finish and check every plan step before marking verification.')
    let commit = commitArg

    if (!commit) {
      const ran = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' })
      commit = ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : 'verified'
    }

    setFrontMatterFields(plan.path, { verified_commit: commit, verified_revision: plan.bodyRevision }, expectedRevision)
    process.stdout.write(`Verified: ${commit}\n`)
  } catch (error) {
    exitWith(2, `${error.message}\n`)
  }
}

const buildLessonsCommand = (...args) => {
  try {
    if (args[0] === 'record' && args.length === 5) {
      const [, file, context, from, to] = args
      const lesson = recordBuildLesson({ file, context, from, to, input: readFileSync(0, 'utf8') })
      process.stdout.write(`${lesson.created ? 'Recorded' : 'Already recorded'} build lesson: ${lesson.path}\n`)
    } else if (args.length <= 1 && args[0] !== 'record') {
      process.stdout.write(listBuildLessons(args[0]))
    } else {
      exitWith(2, BUILD_LESSONS_USAGE)
    }
  } catch (error) {
    exitWith(2, `${error.message}\n`)
  }
}

const buildPacketCommand = (...args) => {
  const { values: { revision, baseline, fingerprint = false }, positionals: [file, ...extra] } = readOptions(args, BUILD_PACKET_OPTIONS, BUILD_PACKET_USAGE)
  if (file === undefined || extra.length > 0 || !/^[a-f0-9]{16}$/.test(revision ?? '') ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline ?? '')) {
    exitWith(2, BUILD_PACKET_USAGE)
  }
  const result = buildPacket({ file, revision, baseline, fingerprintOnly: fingerprint, input: fingerprint ? undefined : readFileSync(0, 'utf8') })
  process.stdout.write(result.mode === 'full'
    ? `Mode: full\nReason: ${result.reason}\n`
    : `Mode: focused\n${result.path === undefined ? '' : `Packet: ${result.path}\n`}Fingerprint: ${result.fingerprint}\n`)
}

const send = (request, response, status, contentType, body, extraHeaders = {}) => {
  response.writeHead(status, { 'Content-Type': contentType, ...SECURITY_HEADERS, ...extraHeaders })
  response.end(request.method === 'HEAD' ? undefined : body)
}

const parseAddress = (requestUrl, port) => {
  try {
    const { pathname, searchParams } = new URL(requestUrl, baseUrlOf(port))

    return { pathname, searchParams, segments: pathname.split('/').slice(1).map(decodeURIComponent) }
  } catch {
    return undefined
  }
}

const hashOfScript = script => `'sha256-${createHash('sha256').update(script).digest('base64')}'`

const webPage = (name, status = 200) => {
  const body = readFileSync(join(WEB_DIR, name), 'utf8')
  const scriptHashes = [...body.matchAll(INLINE_SCRIPT_PATTERN)].map(([, script]) => hashOfScript(script))

  return {
    status,
    contentType: HTML,
    body,
    headers: { 'Content-Security-Policy': [CONTENT_SECURITY_POLICY, `script-src ${["'self'", ...scriptHashes].join(' ')}`].join('; ') },
  }
}

const webFileOf = segments => {
  const path = join(WEB_DIR, ...segments)
  const extension = extname(path)
  const isWebFile =
    segments.every(segment => WEB_FILE_NAME_PATTERN.test(segment)) &&
    Object.hasOwn(WEB_FILE_CONTENT_TYPES, extension) &&
    statSync(path, { throwIfNoEntry: false })?.isFile() === true

  if (!isWebFile) {
    return undefined
  }

  return extension === '.html'
    ? webPage(join(...segments))
    : { status: 200, contentType: WEB_FILE_CONTENT_TYPES[extension], body: readFileSync(path) }
}

const asJson = (status, data) => ({ status, contentType: JSON_TYPE, body: JSON.stringify(data) })
const notFound = area =>
  area === 'api' ? asJson(404, { error: 'Nothing is saved at this address.' }) : webPage('404.html', 404)
const redirectTo = address => ({ status: 302, contentType: PLAIN_TEXT, body: '', headers: { Location: address } })

const routeRead = ({ pathname, searchParams, segments }, method = 'GET') => {
  const [area, ...rest] = segments

  if (pathname === '/') {
    return webPage('index.html')
  }
  if (pathname === '/doc') {
    const [kind, project, id] = ['kind', 'project', 'id'].map(name => searchParams.get(name))

    if (method === 'HEAD' && !searchParams.has('kind') && !searchParams.has('project') && !searchParams.has('id')) {
      return webPage('doc.html')
    }

    return kind && project && id && readDocument(kind, project, id) !== undefined ? webPage('doc.html') : undefined
  }
  if (pathname === '/health') {
    return asJson(200, { app: APP_NAME, version: VERSION, pid: process.pid })
  }
  if (area === 'doc' && rest.length === 3) {
    return readDocument(...rest) === undefined ? undefined : redirectTo(pageAddressOf(...rest))
  }
  if (area === 'api' && pathname === '/api/index') {
    return asJson(200, describeIndex())
  }
  if (area === 'api' && pathname === '/api/search') {
    return asJson(200, searchDocuments(searchParams.get('q') ?? '', { includeArchived: searchParams.get('archived') === 'true' }))
  }
  if (area === 'api' && pathname === '/api/spend') {
    const rawDays = searchParams.get('days')
    const parsedDays = rawDays === null || rawDays === '' ? 7 : Number(rawDays)
    const days = Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : 7
    const project = searchParams.get('project') ?? undefined

    return asJson(200, summarizeSpend({ days, project, includeCalendarWeek: days === 7 }))
  }
  if (area === 'api' && rest[0] === 'doc' && rest.length === 4) {
    const document = readDocument(...rest.slice(1))

    return document === undefined ? undefined : asJson(200, describeDocument(document))
  }
  if (area === 'api' && rest[0] === 'doc' && rest[4] === 'images' && rest.length === 6) {
    const document = readDocument(...rest.slice(1, 4))
    const imagePath = document === undefined ? undefined : findSavedImage(document, rest[5])

    return imagePath === undefined
      ? undefined
      : { status: 200, contentType: IMAGE_CONTENT_TYPES[extname(imagePath).toLowerCase()], body: readFileSync(imagePath) }
  }

  return webFileOf(segments)
}

const WHOLE_NUMBER_PATTERN = /^\d+$/

const findChange = segments => {
  const [area, doc, kind, project, id, part, sectionNumber, tasksWord, taskNumber] = segments

  if (area !== 'api' || doc !== 'doc') {
    return undefined
  }
  if (segments.length === 6 && part === 'archived') {
    return {
      document: [kind, project, id],
      field: 'isArchived',
      whenMissing: 'Nothing is saved at this address.',
      apply: isArchived => setArchived(kind, project, id, isArchived),
    }
  }
  if (segments.length === 9 && part === 'sections' && tasksWord === 'tasks') {
    return {
      document: [kind, project, id],
      field: 'isDone',
      whenMissing: 'There is no box to tick at this address.',
      validate: before => {
        if (!WHOLE_NUMBER_PATTERN.test(sectionNumber)) {
          return undefined
        }
        const targetSection = before.sections[Number(sectionNumber)]

        if (targetSection === undefined) {
          return undefined
        }
        const sectionLayout = allKinds()[before.kind]?.sections?.find(section => section.name === targetSection.name)

        return sectionLayout?.isChecklist === true ? undefined : `Section "## ${targetSection.name}" is not a checklist.`
      },
      apply: isDone =>
        WHOLE_NUMBER_PATTERN.test(sectionNumber) && WHOLE_NUMBER_PATTERN.test(taskNumber)
          ? setTaskDone(kind, project, id, {
              sectionNumber: Number(sectionNumber),
              taskNumber: Number(taskNumber),
              isDone,
            })
          : undefined,
    }
  }

  return undefined
}

const readBody = request =>
  new Promise((resolve, reject) => {
    const chunks = []
    let size = 0

    request.on('data', chunk => {
      size += chunk.length
      if (size > MAX_CHANGE_BODY_BYTES) {
        reject(new Error('too large'))
        request.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })

const parseChange = (text, field) => {
  try {
    const parsed = JSON.parse(text)

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed[field] !== 'boolean') {
      return { error: `Send {"${field}": true} or {"${field}": false}.` }
    }
    if (parsed.revision !== undefined && typeof parsed.revision !== 'string') {
      return { error: 'revision must be a string.' }
    }

    return { isOn: parsed[field], revision: parsed.revision }
  } catch {
    return { error: `Send {"${field}": true} or {"${field}": false}.` }
  }
}

const routeChange = async (request, { document, field, whenMissing, validate, apply }) => {
  if (request.headers.origin !== `http://${request.headers.host}`) {
    return asJson(403, { error: 'A document can be changed only from the Workdesk page.' })
  }
  if (!/^application\/json(;|$)/.test(request.headers['content-type'] ?? '')) {
    return asJson(415, { error: 'Send the change as JSON.' })
  }
  if (Number(request.headers['content-length'] ?? 0) > MAX_CHANGE_BODY_BYTES) {
    return asJson(413, { error: 'The change is too large.' })
  }

  let body

  try {
    body = await readBody(request)
  } catch {
    return asJson(413, { error: 'The change is too large.' })
  }

  const parsed = parseChange(body, field)

  if (parsed.error !== undefined) {
    return asJson(400, { error: parsed.error })
  }

  const { isOn, revision } = parsed
  const before = readDocument(...document)

  if (before !== undefined && revision !== undefined && revisionOf(before.path) !== revision) {
    return asJson(409, {
      error: 'This document changed since you opened it. Reloading it now — tick that item again.',
    })
  }

  if (before !== undefined) {
    const validationError = validate?.(before)

    if (validationError !== undefined) {
      return asJson(400, { error: validationError })
    }
    recordChanges(before)
  }

  const changed = apply(isOn)

  return changed === undefined
    ? asJson(404, { error: whenMissing })
    : asJson(200, describeDocument(changed))
}

const routePark = async request => {
  if (request.headers.origin !== `http://${request.headers.host}`) {
    return asJson(403, { error: 'A document can be changed only from the Workdesk page.' })
  }
  if (!/^application\/json(;|$)/.test(request.headers['content-type'] ?? '')) {
    return asJson(415, { error: 'Send the change as JSON.' })
  }
  if (Number(request.headers['content-length'] ?? 0) > MAX_CHANGE_BODY_BYTES) {
    return asJson(413, { error: 'The change is too large.' })
  }

  let body

  try {
    body = await readBody(request)
  } catch {
    return asJson(413, { error: 'The change is too large.' })
  }

  let parsed

  try {
    parsed = JSON.parse(body)
  } catch {
    return asJson(400, { error: 'Send {"text": "..."} with 1 to 500 characters.' })
  }

  const text = typeof parsed?.text === 'string' ? parsed.text.replace(/\s+/g, ' ').trim() : ''

  if (text.length === 0 || text.length > MAX_PARK_TEXT_LENGTH) {
    return asJson(400, { error: `Send {"text": "..."} with 1 to ${MAX_PARK_TEXT_LENGTH} characters.` })
  }

  let project

  if (parsed.project !== undefined && parsed.project !== null && parsed.project !== '') {
    const trimmedProject = typeof parsed.project === 'string' ? parsed.project.replace(/\s+/g, ' ').trim() : ''

    if (!SAFE_PROJECT_PATTERN.test(trimmedProject) || trimmedProject === '.' || trimmedProject === '..') {
      return asJson(400, { error: 'Invalid project name.' })
    }
    project = trimmedProject
  }

  const parked = parkThought(text, { project })

  return asJson(200, {
    kind: parked.kind,
    project: parked.project,
    id: parked.id,
    path: parked.path,
    item: parked.item,
  })
}

const answerRequest = async (request, response) => {
  const port = request.socket.localPort

  if (![`${HOST}:${port}`, `localhost:${port}`].includes(request.headers.host)) {
    return send(request, response, 403, PLAIN_TEXT, 'This web app answers only on this computer.\n')
  }

  try {
    const address = parseAddress(request.url, port)
    const change = address === undefined ? undefined : findChange(address.segments)
    const isReading = request.method === 'GET' || request.method === 'HEAD'

    if (request.method === 'PUT' && change !== undefined) {
      const answer = await routeChange(request, change)

      return send(request, response, answer.status, answer.contentType, answer.body, answer.headers)
    }
    if (request.method === 'POST' && address?.pathname === '/api/park') {
      const answer = await routePark(request)

      return send(request, response, answer.status, answer.contentType, answer.body, answer.headers)
    }
    if (!isReading) {
      return send(request, response, 405, PLAIN_TEXT, 'This address can only be read.\n', { Allow: 'GET, HEAD' })
    }

    const answer = (address === undefined ? undefined : routeRead(address, request.method)) ?? notFound(address?.segments[0])

    return send(request, response, answer.status, answer.contentType, answer.body, answer.headers)
  } catch (failure) {
    return send(request, response, 500, PLAIN_TEXT, `The page could not be drawn: ${failure.message}\n`)
  }
}

const serve = () => {
  const server = createServer(answerRequest)

  server.on('error', failure => {
    exitWith(
      1,
      failure.code === 'EADDRINUSE'
        ? `Port ${configuredPort()} is already in use. Set WORKDESK_PORT to a free port and try again.\n`
        : `The web app could not start: ${failure.message}\n`,
    )
  })
  server.listen(configuredPort(), HOST, () => {
    process.stdout.write(`Workdesk: ${baseUrlOf(server.address().port)}/\n`)
  })
}

const inspectPort = async port => {
  try {
    const answered = await fetch(`${baseUrlOf(port)}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })
    const health = await answered.json()

    return health.app === APP_NAME ? { holder: 'workdesk', ...health } : { holder: 'another program' }
  } catch (failure) {
    return { holder: failure.cause?.code === 'ECONNREFUSED' ? 'nobody' : 'another program' }
  }
}

const waitUntil = async isTrue => {
  for (let poll = 0; poll < MAX_POLLS; poll += 1) {
    if (await isTrue()) {
      return true
    }
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS))
  }

  return false
}

const isWorkdeskServer = pid =>
  Number.isInteger(pid) &&
  pid > 0 &&
  spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout?.includes(SERVER_COMMAND_MARK) === true

const stopServer = async (port, pid) => {
  if (!isWorkdeskServer(pid)) {
    return false
  }
  try {
    process.kill(pid)
  } catch {
    return false
  }

  return waitUntil(async () => (await inspectPort(port)).holder === 'nobody')
}

const explainUnstoppable = (port, pid) =>
  `Port ${port} answers as Workdesk, but process ${pid} is not a Workdesk server, so nothing was stopped. Set WORKDESK_PORT to a free port and try again.\n`

const findPageOfFile = documentFile => {
  const realPath = realpathSync(documentFile)
  const document = listDocuments().find(listed => realpathSync(listed.path) === realPath)

  return document === undefined ? undefined : `/doc/${document.kind}/${document.project}/${document.id}`
}

const open = async (pageOrFile = HOME_PAGE) => {
  // Moving a document here would break the address or the file that was asked for.
  if (pageOrFile === HOME_PAGE) {
    refresh()
  }

  const isFile = statSync(pageOrFile, { throwIfNoEntry: false })?.isFile() === true
  const page = isFile ? findPageOfFile(pageOrFile) : pageOrFile

  if (page === undefined) {
    exitWith(2, `${pageOrFile} is not a document Workdesk shows. The list command prints the files it does show.\n`)
  }
  if (!PAGE_PATH_PATTERN.test(page)) {
    exitWith(
      2,
      'The page to open must be a saved file, or must be a path of the web app, such as /doc/plan/<project>/<id>.\n',
    )
  }

  const port = configuredPort()
  let { holder, version, pid } = await inspectPort(port)

  if (holder === 'workdesk' && version !== VERSION) {
    if (!(await stopServer(port, pid))) {
      exitWith(1, explainUnstoppable(port, pid))
    }
    holder = 'nobody'
  }
  if (holder === 'another program') {
    exitWith(1, `Port ${port} is in use by another program. Set WORKDESK_PORT to a free port and try again.\n`)
  }
  if (holder === 'nobody') {
    spawn(process.execPath, [SCRIPT_PATH, 'serve'], { cwd: homedir(), detached: true, stdio: 'ignore' }).unref()
    if (!(await waitUntil(async () => (await inspectPort(port)).holder === 'workdesk'))) {
      exitWith(1, `The web app did not start. Run this to see why: ${SCRIPT_PATH} serve\n`)
    }
  }

  const url = `${baseUrlOf(port)}${page}`
  const browserCommand = process.env.WORKDESK_BROWSER || (process.platform === 'darwin' ? 'open' : 'xdg-open')

  spawn(browserCommand, [url], { detached: true, stdio: 'ignore' })
    .on('error', () => process.stderr.write(`Could not start ${browserCommand}. Open the address yourself.\n`))
    .unref()
  process.stdout.write(`Workdesk: ${url}\n`)
}

const stop = async () => {
  const port = configuredPort()
  const { holder, pid } = await inspectPort(port)

  if (holder !== 'workdesk') {
    process.stdout.write('Workdesk is not running.\n')
  } else if (await stopServer(port, pid)) {
    process.stdout.write('Workdesk stopped.\n')
  } else {
    exitWith(1, explainUnstoppable(port, pid))
  }
}

const findInstallPaths = () => {
  const dataDir = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')

  return {
    launcher: join(homedir(), '.local', 'bin', APP_NAME),
    completions: {
      fish: join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'fish', 'completions', `${APP_NAME}.fish`),
      zsh: join(dataDir, 'zsh', 'site-functions', `_${APP_NAME}`),
      bash: join(dataDir, 'bash-completion', 'completions', APP_NAME),
    },
  }
}

const isOurLauncher = launcher => existsSync(launcher) && readFileSync(launcher, 'utf8').includes(LAUNCHER_MARK)

const writeInstalledFile = (path, content) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

const listPaths = paths => paths.map(path => `  ${path}\n`).join('')

const install = () => {
  const { launcher, completions } = findInstallPaths()

  if (existsSync(launcher) && !isOurLauncher(launcher)) {
    exitWith(1, `${launcher} already exists and is not this command, so nothing was installed. Move it away and install again.\n`)
  }

  writeInstalledFile(launcher, LAUNCHER)
  chmodSync(launcher, 0o755)
  for (const [shell, completionsPath] of Object.entries(completions)) {
    writeInstalledFile(completionsPath, `${COMPLETIONS_BY_SHELL[shell]}\n`)
  }

  const isOnPath = (process.env.PATH ?? '').split(':').includes(dirname(launcher))

  process.stdout.write(
    `Installed ${APP_NAME} ${VERSION}:\n${listPaths([launcher, ...Object.values(completions)])}${
      isOnPath
        ? `Open a new terminal, then run: ${APP_NAME}\n`
        : `${dirname(launcher)} is not on your PATH. Add it, open a new terminal, then run: ${APP_NAME}\n`
    }${addClaudeSettings()}`,
  )
}

const runOrStopUpdating = (command, commandArguments) => {
  const ran = spawnSync(command, commandArguments, { stdio: 'inherit' })

  if (ran.status !== 0) {
    exitWith(
      1,
      `${[command, ...commandArguments].join(' ')} ${ran.error?.code === 'ENOENT' ? 'was not found' : 'failed'}. Workdesk was not updated.\n`,
    )
  }
}

const restartWithNewestCopy = async launcher => {
  const port = configuredPort()
  const { holder, pid } = await inspectPort(port)

  if (holder !== 'workdesk') {
    return
  }
  if (!(await stopServer(port, pid))) {
    exitWith(1, explainUnstoppable(port, pid))
  }
  const [command, serveArguments] = isOurLauncher(launcher)
    ? [launcher, ['serve']]
    : [process.execPath, [SCRIPT_PATH, 'serve']]
  spawn(command, serveArguments, { cwd: homedir(), detached: true, stdio: 'ignore' }).unref()
  if (!(await waitUntil(async () => (await inspectPort(port)).holder === 'workdesk'))) {
    exitWith(1, 'Workdesk was updated, but the web app did not start again. Run: workdesk open\n')
  }
  process.stdout.write('Restarted the web app with the new version. Reload the page to see it.\n')
}

const isCommandOnPath = command =>
  (process.env.PATH ?? '').split(':').some(dir => dir !== '' && existsSync(join(dir, command)))

const compareVersions = (one, other) => {
  const oneParts = one.split('.').map(Number)
  const otherParts = other.split('.').map(Number)
  const length = Math.max(oneParts.length, otherParts.length)

  for (let index = 0; index < length; index += 1) {
    const difference = (oneParts[index] || 0) - (otherParts[index] || 0)

    if (difference !== 0) {
      return difference
    }
  }

  return one.localeCompare(other)
}

const newestInstalledVersion = () => {
  if (IS_PLUGIN_CACHE_COPY) {
    try {
      const versions = readdirSync(INSTALLED_VERSIONS_DIR).filter(name =>
        existsSync(join(INSTALLED_VERSIONS_DIR, name, LAUNCHER_MARK)),
      )

      if (versions.length > 0) {
        return versions.sort(compareVersions).at(-1)
      }
    } catch {
      return VERSION
    }
  }

  try {
    return JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8')).version
  } catch {
    return VERSION
  }
}

const locoRecordsFileOf = () => {
  const primary = join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code')
  const fallback = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'loco', 'claude-code')
  const home = existsSync(primary) ? primary : fallback

  return join(home, 'plugins', 'installed_plugins.json')
}

const locoVersionHeld = (recordsFile, pluginName, expectedVersion) => {
  try {
    const records = JSON.parse(readFileSync(recordsFile, 'utf8'))
    const versionsHeld = [...new Set((records.plugins?.[pluginName] || []).map(record => record.version).filter(Boolean))]
    const otherVersions = versionsHeld.filter(version => version !== expectedVersion)

    return (otherVersions.length > 0 ? otherVersions : versionsHeld).join(' and ')
  } catch {
    return ''
  }
}

const updateLoco = (marketplace, expectedVersion) => {
  const pluginName = `${APP_NAME}@${marketplace}`
  const recordsFile = locoRecordsFileOf()

  if (marketplace === 'claude-work-plugins') {
    spawnSync('loco', ['marketplace', 'add', 'jorden-parker/claude-work-plugins'], { stdio: 'ignore' })
  }

  const ranCommands = [
    ['marketplace', 'update', marketplace],
    ['plugin', 'install', pluginName],
    ['plugin', 'update', pluginName],
  ]
  const allSucceeded = ranCommands.every(
    commandArguments => spawnSync('loco', commandArguments, { stdio: ['ignore', 'inherit', 'inherit'] }).status === 0,
  )
  const locoVersion = locoVersionHeld(recordsFile, pluginName, expectedVersion)

  if (allSucceeded && locoVersion === expectedVersion) {
    process.stdout.write(`loco has Workdesk ${locoVersion}, the same as claude. Restart loco to load it.\n`)
    return
  }
  if (allSucceeded && locoVersion === '') {
    process.stdout.write(
      `loco updated its copy of the plugin, but which version it has could not be checked: ${recordsFile} could not be read. Restart loco to load it.\n`,
    )
    return
  }

  exitWith(
    1,
    `Workdesk is updated for claude (${expectedVersion}), but loco has ${
      locoVersion ? `version ${locoVersion}` : 'no readable record'
    }.\nUpdate loco (loco update) and run workdesk update again, or run: loco marketplace update ${marketplace} && loco plugin update ${pluginName}\n`,
  )
}

const update = async () => {
  const targetMarketplace = IS_PLUGIN_CACHE_COPY ? MARKETPLACE : 'claude-work-plugins'

  if (IS_PLUGIN_CACHE_COPY) {
    runOrStopUpdating('claude', ['plugin', 'marketplace', 'update', targetMarketplace])
    runOrStopUpdating('claude', ['plugin', 'update', `${APP_NAME}@${targetMarketplace}`])
  } else {
    runOrStopUpdating('git', ['-C', PLUGIN_DIR, 'pull', '--ff-only'])
  }

  const { launcher } = findInstallPaths()

  if (isOurLauncher(launcher)) {
    runOrStopUpdating(launcher, ['install'])
  } else {
    process.stdout.write(addClaudeSettings())
  }
  await restartWithNewestCopy(launcher)
  process.stdout.write('Restart Claude Code: a session that is already open keeps the old version.\n')
  if (isCommandOnPath('loco')) {
    updateLoco(targetMarketplace, newestInstalledVersion())
  }
}

const uninstall = async () => {
  const { launcher, completions } = findInstallPaths()
  const removedSettings = removeClaudeSettings()

  if (!isOurLauncher(launcher)) {
    process.stdout.write(
      `${removedSettings}Workdesk is not installed as a command. ${removedSettings === '' ? 'Nothing' : 'Nothing else'} was removed.\n`,
    )
    return
  }

  const removedPaths = [launcher, ...Object.values(completions)].filter(path => existsSync(path))
  const port = configuredPort()
  const { holder, pid } = await inspectPort(port)
  const hasStoppedServer = holder === 'workdesk' && (await stopServer(port, pid))

  removedPaths.forEach(path => rmSync(path))
  process.stdout.write(
    `Removed:\n${listPaths(removedPaths)}${removedSettings}${hasStoppedServer ? 'Stopped the web app.\n' : ''}Your documents and the Claude Code plugin are untouched.\n`,
  )
}

const printCompletions = shell => {
  if (!Object.hasOwn(COMPLETIONS_BY_SHELL, shell ?? '')) {
    exitWith(2, 'completions needs a shell: fish, zsh or bash.\n')
  }
  process.stdout.write(`${COMPLETIONS_BY_SHELL[shell]}\n`)
}

const printVersion = () => process.stdout.write(`${VERSION}\n`)
const printUsage = () => process.stdout.write(USAGE)

// Each of these works on the project of the current folder, unless an option names another.
const OPTIONS_THAT_NAME_A_PROJECT = {
  save: ['--in'],
  'plan-draft': ['--in'],
  list: ['--all', '--for'],
  park: ['--project', '--no-project', '--all'],
  show: [],
  'build-lessons': [],
  'collect-day': [],
}

const stopWithoutProject = (commandName, commandArguments, { folder, mainFolder }) => {
  if (commandName === 'build-packet') {
    exitWith(1, `${folder} was removed, so it has no changes to review. Run this in a checkout that is there.\n`)
  }

  const options = OPTIONS_THAT_NAME_A_PROJECT[commandName]
  const isProjectNamed = options?.some(option =>
    commandArguments.some(argument => argument === option || argument.startsWith(`${option}=`)),
  )

  if (mainFolder === undefined && options !== undefined && !isProjectNamed) {
    exitWith(1, `${folder} was removed, and no saved document says which repository it belonged to. Go to the repository's folder and run this again.\n`)
  }
}

const COMMANDS = {
  save,
  assign,
  'plan-draft': planDraft,
  template: printTemplate,
  check,
  'mark-verified': markVerified,
  'build-lessons': buildLessonsCommand,
  'build-packet': buildPacketCommand,
  browser: browserCommand,
  list,
  kinds: printKinds,
  show,
  search: searchCommand,
  park,
  'collect-day': collectDayCommand,
  'digest-days': digestDaysCommand,
  spend: spendCommand,
  raw: printRawFolders,
  tidy,
  organise: organiseCommand,
  names,
  serve,
  open,
  stop,
  install,
  update,
  uninstall,
  completions: printCompletions,
  version: printVersion,
  '--version': printVersion,
  help: printUsage,
  '--help': printUsage,
  '-h': printUsage,
}
const [commandName = 'open', ...commandArguments] = process.argv.slice(2)

if (!Object.hasOwn(COMMANDS, commandName)) {
  exitWith(2, USAGE)
}

const removed = leaveRemovedFolder(findSavedMainFolder)

if (removed !== undefined) {
  stopWithoutProject(commandName, commandArguments, removed)
}
await COMMANDS[commandName](...commandArguments)
