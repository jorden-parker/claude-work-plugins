#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  allKinds,
  findProblemsInFile,
  isKind,
  listDocuments,
  readDocument,
  readLayout,
  renderTemplate,
  resolveProjectName,
  saveDocument,
} from './documents.mjs'
import { renderDocumentPage, renderIndexPage, renderNotFoundPage } from './pages.mjs'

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
const PAGE_PATH_PATTERN = /^\/(?!\/)[A-Za-z0-9._~/?=&%-]*$/
const ASSET_CONTENT_TYPES = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'icon.svg': 'image/svg+xml',
}
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}
const HTML = 'text/html; charset=utf-8'
const PLAIN_TEXT = 'text/plain; charset=utf-8'
const COMMAND_GUIDE = [
  { name: 'open', takes: '[page or file]', purpose: 'start the web app if it is not running, and open it in the browser' },
  { name: 'serve', takes: '', purpose: 'run the web app in this terminal' },
  { name: 'stop', takes: '', purpose: 'stop the web app that open started' },
  { name: 'list', takes: '[kind]', purpose: "list this project's documents, newest first" },
  { name: 'kinds', takes: '', purpose: 'print every kind of document there is' },
  { name: 'template', takes: '<layout>', purpose: 'print the layout every document of the kind must follow' },
  { name: 'save', takes: '<layout>', purpose: 'read a document on standard input, check its layout, and save it' },
  { name: 'check', takes: '<layout> <file>', purpose: 'check that a saved file still follows its layout' },
  { name: 'install', takes: '', purpose: 'put the workdesk command and its shell completions in your home folder' },
  { name: 'update', takes: '', purpose: 'update Workdesk to the newest version' },
  { name: 'uninstall', takes: '', purpose: 'remove the workdesk command and its completions, and keep every document' },
  { name: 'completions', takes: '<shell>', purpose: 'print the completions for fish, zsh or bash' },
  { name: 'version', takes: '', purpose: 'print the version' },
  { name: 'help', takes: '', purpose: 'print this' },
]
const COMMANDS_TAKING_FILES = ['save', 'template', 'check']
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
    `complete -c ${APP_NAME} -n ${fishConditionAt(2, ['list'])} -a '(${APP_NAME} kinds 2>/dev/null)'`,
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
elif (( CURRENT == 3 )); then
  case $words[2] in
    list) compadd -- \${(f)"$(${APP_NAME} kinds 2>/dev/null)"} ;;
    completions) compadd ${SHELLS.join(' ')} ;;
    ${COMMANDS_TAKING_FILES.join('|')}) _files ;;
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
    list) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "$(${APP_NAME} kinds 2>/dev/null)" -- "$current")) ;;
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

const save = layoutFile => {
  const layout = readLayoutOrExit('save', layoutFile)
  const saved = saveDocument(layout, readFileSync(0, 'utf8'))

  if (saved.problems.length > 0) {
    exitWith(
      1,
      `${capitalise(layout.kind)} rejected, nothing was saved. Fix these and save again:\n${listProblems(
        saved.problems,
      )}\n\nEvery ${layout.kind} must follow this layout:\n\n${renderTemplate(layout)}`,
    )
  }

  process.stdout.write(
    `Saved ${layout.kind}: ${saved.path}\nPage: ${baseUrlOf(configuredPort())}/doc/${layout.kind}/${saved.project}/${saved.id}\n`,
  )
}

const printTemplate = layoutFile => {
  process.stdout.write(renderTemplate(readLayoutOrExit('template', layoutFile)))
}

const check = (layoutFile, documentFile) => {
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
  process.stdout.write(`${documentFile} follows the ${layout.kind} layout.\n`)
}

const printKinds = () => {
  process.stdout.write(
    Object.keys(allKinds())
      .map(kind => `${kind}\n`)
      .join(''),
  )
}

const list = kind => {
  if (kind !== undefined && !isKind(kind)) {
    exitWith(2, `list takes one of: ${Object.keys(allKinds()).join(', ')}.\n`)
  }

  const project = resolveProjectName()
  const documents = listDocuments({ kind, project })

  process.stdout.write(
    documents.length === 0
      ? `No documents saved for ${project}.\n`
      : documents.map(document => `${document.kind}  ${document.path}  ${document.title}\n`).join(''),
  )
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

const routeRequest = ({ pathname, searchParams, segments }) => {
  const [area, ...rest] = segments

  if (pathname === '/') {
    const kind = searchParams.get('kind')
    const project = searchParams.get('project') ?? undefined

    return {
      contentType: HTML,
      body: renderIndexPage(listDocuments(), { kind: isKind(kind) ? kind : undefined, project }),
    }
  }
  if (pathname === '/health') {
    return {
      contentType: 'application/json',
      body: JSON.stringify({ app: APP_NAME, version: VERSION, pid: process.pid }),
    }
  }
  if (area === 'doc' && rest.length === 3) {
    const document = readDocument(...rest)

    return document === undefined ? undefined : { contentType: HTML, body: renderDocumentPage(document) }
  }
  if (area === 'assets' && rest.length === 1 && Object.hasOwn(ASSET_CONTENT_TYPES, rest[0])) {
    return { contentType: ASSET_CONTENT_TYPES[rest[0]], body: readFileSync(join(PLUGIN_DIR, 'web', rest[0])) }
  }

  return undefined
}

const answerRequest = (request, response) => {
  const port = request.socket.localPort

  if (![`${HOST}:${port}`, `localhost:${port}`].includes(request.headers.host)) {
    return send(request, response, 403, PLAIN_TEXT, 'This web app answers only on this computer.\n')
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(request, response, 405, PLAIN_TEXT, 'This web app is read-only.\n', { Allow: 'GET, HEAD' })
  }

  try {
    const address = parseAddress(request.url, port)
    const answer = address === undefined ? undefined : routeRequest(address)

    return answer === undefined
      ? send(request, response, 404, HTML, renderNotFoundPage())
      : send(request, response, 200, answer.contentType, answer.body)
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

const open = async (pageOrFile = '/') => {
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
    }`,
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

const update = () => {
  if (IS_PLUGIN_CACHE_COPY) {
    runOrStopUpdating('claude', ['plugin', 'marketplace', 'update', MARKETPLACE])
    runOrStopUpdating('claude', ['plugin', 'update', `${APP_NAME}@${MARKETPLACE}`])
  } else {
    runOrStopUpdating('git', ['-C', PLUGIN_DIR, 'pull', '--ff-only'])
  }

  const { launcher } = findInstallPaths()

  if (isOurLauncher(launcher)) {
    runOrStopUpdating(launcher, ['install'])
  }
}

const uninstall = async () => {
  const { launcher, completions } = findInstallPaths()

  if (!isOurLauncher(launcher)) {
    process.stdout.write('Workdesk is not installed as a command. Nothing was removed.\n')
    return
  }

  const removedPaths = [launcher, ...Object.values(completions)].filter(path => existsSync(path))
  const port = configuredPort()
  const { holder, pid } = await inspectPort(port)
  const hasStoppedServer = holder === 'workdesk' && (await stopServer(port, pid))

  removedPaths.forEach(path => rmSync(path))
  process.stdout.write(
    `Removed:\n${listPaths(removedPaths)}${hasStoppedServer ? 'Stopped the web app.\n' : ''}Your documents and the Claude Code plugin are untouched.\n`,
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

const COMMANDS = {
  save,
  template: printTemplate,
  check,
  list,
  kinds: printKinds,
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
await COMMANDS[commandName](...commandArguments)
