#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  KINDS,
  SAVABLE_KINDS,
  isKind,
  listDocuments,
  readDocument,
  renderTemplate,
  resolveProjectName,
  saveDocument,
} from './documents.mjs'
import { renderDocumentPage, renderIndexPage, renderNotFoundPage } from './pages.mjs'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const PLUGIN_DIR = join(dirname(SCRIPT_PATH), '..')
const VERSION = JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8')).version
const APP_NAME = 'workdesk'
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
const USAGE = `Usage: workdesk.mjs <command>

  save <kind>       read a document on standard input, check its layout, and save it
  template <kind>   print the layout every document of the kind must follow
  list [kind]       list this project's documents, newest first
  serve             run the web app in this terminal
  open [page]       start the web app if it is not running, and open it in the browser
  stop              stop the web app that open started

Kinds to save: ${SAVABLE_KINDS.join(', ').replace(/, (?=[^,]*$)/, ' or ')}. list also takes handoff.
`

const configuredPort = () => Number(process.env.WORKDESK_PORT || DEFAULT_PORT)
const baseUrlOf = port => `http://${HOST}:${port}`
const capitalise = word => word.charAt(0).toUpperCase() + word.slice(1)

const exitWith = (exitCode, message) => {
  process.stderr.write(message)
  process.exit(exitCode)
}

const requireSavableKind = (commandName, kind) => {
  if (!SAVABLE_KINDS.includes(kind)) {
    exitWith(2, `${commandName} needs a kind: log, plan or ticket.\n\n${USAGE}`)
  }
}

const save = kind => {
  requireSavableKind('save', kind)
  const saved = saveDocument(kind, readFileSync(0, 'utf8'))

  if (saved.problems.length > 0) {
    exitWith(
      1,
      `${capitalise(kind)} rejected, nothing was saved. Fix these and save again:\n${saved.problems
        .map(problem => `- ${problem}`)
        .join('\n')}\n\nEvery ${kind} must follow this layout:\n\n${renderTemplate(kind)}`,
    )
  }

  process.stdout.write(
    `Saved ${kind}: ${saved.path}\nPage: ${baseUrlOf(configuredPort())}/doc/${kind}/${saved.project}/${saved.id}\n`,
  )
}

const printTemplate = kind => {
  requireSavableKind('template', kind)
  process.stdout.write(renderTemplate(kind))
}

const list = kind => {
  if (kind !== undefined && !isKind(kind)) {
    exitWith(2, `list takes one of: ${Object.keys(KINDS).join(', ')}.\n`)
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

const open = async (page = '/') => {
  if (!PAGE_PATH_PATTERN.test(page)) {
    exitWith(2, 'The page to open must be a path of the web app, such as /doc/plan/<project>/<id>.\n')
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

const COMMANDS = { save, template: printTemplate, list, serve, open, stop }
const [commandName, ...commandArguments] = process.argv.slice(2)

if (!Object.hasOwn(COMMANDS, commandName ?? '')) {
  exitWith(2, USAGE)
}
await COMMANDS[commandName](...commandArguments)
