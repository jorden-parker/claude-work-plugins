import { statSync } from 'node:fs'
import { createInterface } from 'node:readline'

import {
  allKinds,
  describeMoment,
  documentProgress,
  isActive,
  isKind,
  listDocuments,
  readStore,
  splitByProject,
  type ListedDocument,
} from './documents.mjs'
import { resolveProjectName } from './projects.mjs'

export type CompletionShell = 'fish' | 'zsh' | 'bash'

export interface CompletionCandidate {
  ref: string
  cliRef: string
  kind: string
  id: string
  title: string
  progress?: string
  project: string
  isCurrentProject: boolean
}

export interface ListCompletionCandidatesOptions {
  cwd?: string
  kinds?: readonly string[]
  prefix?: string
  limit?: number
}

export interface PickDocumentOptions {
  title: string
  kinds: readonly string[]
  cwd?: string
  allowNone?: boolean
  noneLabel?: string
  isTTY?: boolean
  readLine?: (prompt: string) => Promise<string>
  write?: (text: string) => void
  limit?: number
}

export type PickDocumentResult =
  | { status: 'picked'; candidate: CompletionCandidate }
  | { status: 'none' }
  | { status: 'cancelled' }
  | { status: 'non_tty'; message: string }

const DEFAULT_COMPLETION_LIMIT = 15
const DEFAULT_PICKER_LIMIT = 9

const sanitizeText = (text: string): string =>
  text.replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()

const safeModifiedMoment = (doc: ListedDocument, isFiledUnder: boolean): string => {
  if (!isFiledUnder) {
    return doc.id
  }
  try {
    return describeMoment(statSync(doc.path).mtime).fileTimestamp
  } catch {
    return doc.id
  }
}

export const listCompletionCandidates = (
  options: ListCompletionCandidatesOptions = {},
): CompletionCandidate[] => {
  const cwd = options.cwd ?? process.cwd()
  const project = resolveProjectName(cwd)
  const kindsMap = allKinds()
  const store = readStore(kindsMap)
  const allowedKinds =
    options.kinds !== undefined && options.kinds.length > 0 ? new Set(options.kinds) : null
  const needle = (options.prefix ?? '').trim().replace(/^#/, '').toLowerCase()
  const limit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : DEFAULT_COMPLETION_LIMIT

  const activeMatching = listDocuments({ store }).filter(doc => {
    if (!isActive(doc)) return false
    if (allowedKinds !== null && !allowedKinds.has(doc.kind)) return false
    if (needle === '') return true
    const cliRef = `${doc.kind}:${doc.id}`.toLowerCase()
    const ref = `#${cliRef}`
    return (
      cliRef.includes(needle) ||
      ref.includes(needle) ||
      doc.id.toLowerCase().includes(needle) ||
      doc.title.toLowerCase().includes(needle)
    )
  })

  if (activeMatching.length === 0) {
    return []
  }

  const { ofProject, ofEveryProject } = splitByProject(activeMatching, project)
  const isCurrentProject = ofProject.length > 0
  const chosen = isCurrentProject ? ofProject : ofEveryProject

  const sorted = [...chosen].sort((a, b) => {
    const momentA = safeModifiedMoment(a, kindsMap[a.kind]?.filedUnder !== undefined)
    const momentB = safeModifiedMoment(b, kindsMap[b.kind]?.filedUnder !== undefined)
    return momentB.localeCompare(momentA)
  })

  return sorted.slice(0, limit).map(doc => {
    const prog = documentProgress(doc, kindsMap)
    const progress = prog === undefined ? undefined : `[${prog.done}/${prog.total}]`
    return {
      ref: `#${doc.kind}:${doc.id}`,
      cliRef: `${doc.kind}:${doc.id}`,
      kind: doc.kind,
      id: doc.id,
      title: doc.title,
      ...(progress === undefined ? {} : { progress }),
      project: doc.project,
      isCurrentProject,
    }
  })
}

export const formatCompletionLines = (
  candidates: readonly CompletionCandidate[],
  shell: CompletionShell,
  valueMode: 'cliRef' | 'id' = 'cliRef',
): string[] =>
  candidates.map(candidate => {
    const value = valueMode === 'id' ? candidate.id : candidate.cliRef
    const cleanTitle = sanitizeText(candidate.title)
    const progressPrefix = candidate.progress ? `${sanitizeText(candidate.progress)} ` : ''
    if (shell === 'fish') {
      return `${value}\t${progressPrefix}${cleanTitle}`
    }
    if (shell === 'zsh') {
      const escapedValue = value.replaceAll(':', '\\:')
      const desc = `${progressPrefix}${cleanTitle}`.replaceAll('\\', '\\\\')
      return `${escapedValue}:${desc}`
    }
    return value
  })

const resolveCompleteRequest = (
  args: string[],
): { shell: CompletionShell; kinds: string[]; prefix?: string; valueMode: 'cliRef' | 'id' } | null => {
  const [shellArg, subcommand, arg2, arg3] = args
  if (shellArg !== 'fish' && shellArg !== 'zsh' && shellArg !== 'bash') {
    return null
  }

  let kinds: string[]
  let prefix: string | undefined
  let valueMode: 'cliRef' | 'id' = 'cliRef'

  switch (subcommand) {
    case 'run':
      kinds = ['plan']
      prefix = arg3 ?? arg2
      break
    case 'plan':
      kinds = ['handoff', 'doc']
      prefix = arg3 ?? arg2
      break
    case 'start':
    case 'ask':
    case 'prompt':
      kinds = ['plan', 'handoff', 'doc']
      prefix = arg3 ?? arg2
      break
    case 'show':
      if (!arg2 || !isKind(arg2)) {
        return null
      }
      kinds = [arg2]
      prefix = arg3
      valueMode = 'id'
      break
    default:
      return null
  }

  if (prefix !== undefined && prefix.startsWith('-')) {
    return null
  }

  return { shell: shellArg, kinds, prefix, valueMode }
}

export const completeCommand = (...args: string[]): void => {
  try {
    const request = resolveCompleteRequest(args)
    if (request === null) {
      return
    }
    const candidates = listCompletionCandidates({
      cwd: process.cwd(),
      kinds: request.kinds,
      prefix: request.prefix,
    })
    const lines = formatCompletionLines(candidates, request.shell, request.valueMode)
    if (lines.length > 0) {
      process.stdout.write(`${lines.join('\n')}\n`)
    }
  } catch {
    // Keep shell completion silent on any error so Tab never prints stack traces.
  }
}

const readLineFromStdin = async (prompt: string, write: (text: string) => void): Promise<string> => {
  write(prompt)
  return await new Promise<string>(resolveLine => {
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
    let settled = false
    rl.once('line', line => {
      settled = true
      rl.close()
      resolveLine(line)
    })
    rl.once('close', () => {
      if (!settled) {
        settled = true
        resolveLine('q')
      }
    })
  })
}

export const pickDocumentInteractively = async (
  options: PickDocumentOptions,
): Promise<PickDocumentResult> => {
  const hasCustomReadLine = typeof options.readLine === 'function'
  const isInteractive = options.isTTY ?? (hasCustomReadLine ? true : Boolean(process.stdin.isTTY))
  const write = options.write ?? ((text: string) => process.stdout.write(text))

  if (!isInteractive && !hasCustomReadLine) {
    const exampleKind = options.kinds[0] ?? 'plan'
    return {
      status: 'non_tty',
      message: `Interactive document picker requires a TTY. Pass a reference directly (e.g. #${exampleKind}:<id>).`,
    }
  }

  const maxItems =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(Math.floor(options.limit), DEFAULT_PICKER_LIMIT)
      : DEFAULT_PICKER_LIMIT

  const candidates = listCompletionCandidates({
    cwd: options.cwd ?? process.cwd(),
    kinds: options.kinds,
    limit: maxItems,
  })

  if (candidates.length === 0 && !options.allowNone) {
    write(`No active ${options.kinds.join('/')} documents found.\n`)
    return { status: 'cancelled' }
  }

  const lines: string[] = [options.title]
  candidates.forEach((candidate, index) => {
    const progressPart = candidate.progress ? ` ${candidate.progress}` : ''
    lines.push(`  ${index + 1}) ${candidate.ref}${progressPart} ${sanitizeText(candidate.title)}`)
  })
  if (options.allowNone) {
    lines.push(`  0) ${options.noneLabel ?? 'None (ask without a document)'}`)
  }
  lines.push('  q) Cancel')
  write(`${lines.join('\n')}\n`)

  const askLine = options.readLine ?? ((prompt: string) => readLineFromStdin(prompt, write))
  const rangeLabel =
    candidates.length > 0
      ? `1-${candidates.length}${options.allowNone ? ', 0' : ''}, q`
      : '0, q'
  const prompt = `Select [${rangeLabel}]: `

  for (let attempts = 0; attempts < 10; attempts += 1) {
    let raw: string
    try {
      raw = await askLine(prompt)
    } catch {
      return { status: 'cancelled' }
    }
    const choice = raw.trim().toLowerCase()
    if (choice === 'q' || choice === 'cancel' || choice === '\u0003') {
      return { status: 'cancelled' }
    }
    if (options.allowNone && choice === '0') {
      return { status: 'none' }
    }
    if (/^[1-9]$/.test(choice)) {
      const idx = Number(choice) - 1
      if (idx >= 0 && idx < candidates.length) {
        return { status: 'picked', candidate: candidates[idx] }
      }
    }
    write(`Invalid choice "${raw.trim()}". `)
  }

  return { status: 'cancelled' }
}
