import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'

import { readChanges, type ChangeLogEntry } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  allKinds,
  describeMoment,
  documentProgress,
  isActive,
  listDocuments,
  tasksOf,
} from './documents.mjs'
import { listParked } from './park.mjs'
import { projectNameOf, resolveProjectDir } from './projects.mjs'
import type { DocumentRecord, KindsMap } from './types.mjs'

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const LEADING_DAY_PATTERN = /^(\d{4}-\d{2}-\d{2})\b/
const SUBHEADING_PATTERN = /^###\s+(.+)$/
const TOP_LEVEL_ITEM_PATTERN = /^(?:[-*+]|\d+[.)])\s+(.+)$/
const INDENTED_LINE_PATTERN = /^\s+\S/

export const isValidCalendarDay = (day: unknown): day is string => {
  if (typeof day !== 'string' || !DAY_PATTERN.test(day)) {
    return false
  }

  const [year, month, date] = day.split('-').map(Number)
  const utc = new Date(Date.UTC(year, month - 1, date))

  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === date
}

const EXCLUDED_DAY_DOC_KINDS = new Set(['day', 'goals', 'progress'])
const MAX_TICKED_ITEMS = 10
const MAX_ITEM_CHARS = 120
const MAX_EXCERPT_CHARS = 350
const GH_TIMEOUT_MS = 8000
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface DigestDaysOptions {
  since?: string
  until?: string
}

interface GitCommitSummary {
  repo: string
  shortHash: string
  subject: string
}

interface GitCommitsResult {
  commits: GitCommitSummary[]
  notChecked: string[]
}

type GhJsonResult = { ok: true; data: unknown } | { ok: false; error: string }

interface GitHubActivityResult {
  checked: boolean
  prsAuthored: Record<string, unknown>[]
  prsReviewed: Record<string, unknown>[]
  commits: Record<string, unknown>[]
  notChecked: string[]
}

interface ObservedDocument {
  doc: DocumentRecord
  entries: ChangeLogEntry[]
}

interface ListItem {
  text: string
  subLines: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const errorCodeOf = (error: unknown): string | undefined =>
  error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined

const truncate = (text: string, maxChars: number): string => {
  const collapsed = text.replace(/\s+/g, ' ').trim()

  return collapsed.length <= maxChars ? collapsed : `${collapsed.slice(0, maxChars - 1).trimEnd()}…`
}

const todayLocalDate = (): string => describeMoment(new Date()).fileTimestamp.slice(0, 10)

const extractGoalHeadings = (goalsDoc: DocumentRecord | undefined): string[] => {
  const goalsSection = goalsDoc?.sections.find(section => section.name === 'Goals')

  if (goalsSection === undefined || goalsSection.body === NOTHING_TO_RECORD) {
    return []
  }

  return goalsSection.body
    .split('\n')
    .flatMap(line => {
      const match = SUBHEADING_PATTERN.exec(line.trim())

      return match === null ? [] : [match[1].trim()]
    })
}

const runProcess = (
  command: string,
  args: string[],
  options: Omit<SpawnSyncOptionsWithStringEncoding, 'encoding'> = {},
): SpawnSyncReturns<string> => spawnSync(command, args, { timeout: GH_TIMEOUT_MS, ...options, encoding: 'utf8' })

const collectGitCommits = (day: string, candidateDirs: (string | undefined)[]): GitCommitsResult => {
  const repos = new Map<string, string>()
  const notChecked: string[] = []

  for (const dir of new Set(candidateDirs.filter((candidate): candidate is string => Boolean(candidate)))) {
    let projectDir: string

    try {
      projectDir = resolveProjectDir(dir)
    } catch {
      continue
    }

    for (const candidate of new Set([dir, projectDir, join(projectDir, '.bare')])) {
      if (!existsSync(candidate)) {
        continue
      }

      const common = runProcess('git', ['-C', candidate, 'rev-parse', '--path-format=absolute', '--git-common-dir'])

      if (errorCodeOf(common.error) === 'ENOENT') {
        notChecked.push('Git commits: git is not installed.')
        return { commits: [], notChecked }
      }
      if (common.status !== 0 || !common.stdout.trim()) {
        continue
      }

      let commonDir: string

      try {
        commonDir = realpathSync(common.stdout.trim())
      } catch {
        continue
      }

      if (!repos.has(commonDir)) {
        repos.set(commonDir, projectNameOf(basename(projectDir)))
      }
      break
    }
  }

  if (repos.size === 0) {
    notChecked.push('Git commits: no git repository found in current folder or saved documents.')
    return { commits: [], notChecked }
  }

  const commits: GitCommitSummary[] = []

  for (const [repoRoot, repoName] of repos.entries()) {
    // --all also reaches detached HEADs of linked worktrees. Include both shared
    // and worktree-specific author email settings, without logging each checkout.
    const worktrees = runProcess('git', ['-C', repoRoot, 'worktree', 'list', '--porcelain', '-z'])
    const checkoutDirs =
      worktrees.status === 0
        ? worktrees.stdout.split('\0').filter(line => line.startsWith('worktree ')).map(line => line.slice(9))
        : []
    const emails = new Set<string>()

    for (const dir of new Set([repoRoot, ...checkoutDirs])) {
      if (!existsSync(dir)) {
        continue
      }

      const common = runProcess('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'])
      if (common.status !== 0 || !common.stdout.trim()) {
        continue
      }

      try {
        if (realpathSync(common.stdout.trim()) !== repoRoot) {
          continue
        }
      } catch {
        continue
      }

      const result = runProcess('git', ['-C', dir, 'config', 'user.email'])

      if (result.status === 0 && result.stdout.trim() !== '') {
        emails.add(result.stdout.trim())
      }
    }

    if (emails.size === 0) {
      notChecked.push(`Git commits in ${repoName}: git user.email is not configured.`)
      continue
    }

    const logRun = runProcess('git', [
      '-C',
      repoRoot,
      'log',
      '--all',
      '--no-merges',
      '--fixed-strings',
      ...[...emails].map(email => `--author=<${email}>`),
      `--since=${day} 00:00`,
      `--until=${day} 23:59:59`,
      '--format=%H%x09%h%x09%s',
    ])

    if (logRun.status !== 0) {
      notChecked.push(`Git commits in ${repoName}: git log failed.`)
      continue
    }

    for (const line of logRun.stdout.split('\n')) {
      if (line.trim() === '') {
        continue
      }
      const [sha, shortHash, ...subjectParts] = line.split('\t')
      const subject = subjectParts.join('\t').trim()

      if (sha) {
        commits.push({ repo: repoName, shortHash, subject })
      }
    }
  }

  return { commits, notChecked }
}

const runGhJson = (args: string[]): GhJsonResult => {
  const ran = runProcess('gh', args)

  if (ran.status !== 0) {
    return { ok: false, error: ran.stderr?.trim() || 'gh command failed' }
  }

  try {
    const data: unknown = JSON.parse(ran.stdout || '[]')
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'invalid JSON from gh' }
  }
}

const asGhRecords = (result: GhJsonResult): Record<string, unknown>[] =>
  result.ok && Array.isArray(result.data) ? result.data.filter(isRecord) : []

const collectGitHubActivity = (day: string): GitHubActivityResult => {
  if (process.env.WORKDESK_NO_GH === '1') {
    return {
      checked: false,
      prsAuthored: [],
      prsReviewed: [],
      commits: [],
      notChecked: ['GitHub activity: skipped (WORKDESK_NO_GH=1).'],
    }
  }

  const auth = runProcess('gh', ['auth', 'status'])

  if (errorCodeOf(auth.error) === 'ENOENT') {
    return {
      checked: false,
      prsAuthored: [],
      prsReviewed: [],
      commits: [],
      notChecked: ['GitHub activity: gh CLI is not installed.'],
    }
  }
  if (auth.status !== 0) {
    return {
      checked: false,
      prsAuthored: [],
      prsReviewed: [],
      commits: [],
      notChecked: ['GitHub activity: gh CLI is not signed in or offline.'],
    }
  }

  const notChecked: string[] = []
  const authored = runGhJson([
    'search',
    'prs',
    '--author=@me',
    `--updated=${day}`,
    '--json',
    'repository,number,title,state,url',
    '--limit',
    '30',
  ])
  const reviewed = runGhJson([
    'search',
    'prs',
    '--reviewed-by=@me',
    `--updated=${day}`,
    '--json',
    'repository,number,title,url',
    '--limit',
    '30',
  ])
  const commits = runGhJson([
    'search',
    'commits',
    '--author=@me',
    `--author-date=${day}`,
    '--json',
    'repository,sha,commit,url',
    '--limit',
    '30',
  ])

  if (!authored.ok) {
    notChecked.push(`GitHub authored PRs: ${authored.error}`)
  }
  if (!reviewed.ok) {
    notChecked.push(`GitHub reviewed PRs: ${reviewed.error}`)
  }
  if (!commits.ok) {
    notChecked.push(`GitHub commits: ${commits.error}`)
  }

  return {
    checked: true,
    prsAuthored: asGhRecords(authored),
    prsReviewed: asGhRecords(reviewed),
    commits: asGhRecords(commits),
    notChecked,
  }
}

const summarizeDayDocument = (document: DocumentRecord, kinds: KindsMap): string => {
  const progress = documentProgress(document, kinds)
  const flags = [
    progress === undefined ? '' : `[${progress.done}/${progress.total}]`,
    document.replacedBy === undefined ? '' : `(replaced by ${document.replacedBy})`,
    document.isArchived ? '(archived)' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const lines = [
    `- \`#${document.kind}:${document.id}\` (${document.project}): ${document.title}${flags ? ` ${flags}` : ''}`,
    `  - File: \`${document.path}\``,
  ]

  if (document.fields.cwd) {
    lines.push(`  - Cwd: \`${document.fields.cwd}\``)
  }

  const checklistNames = new Set(
    (kinds[document.kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const ticked = document.sections
    .filter(section => checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD)
    .flatMap(section => tasksOf(section.body).filter(task => task.isDone))

  if (ticked.length > 0) {
    const shown = ticked.slice(0, MAX_TICKED_ITEMS)
    lines.push(
      `  - Ticked (${ticked.length}): ${shown.map(item => truncate(item.text, MAX_ITEM_CHARS)).join('; ')}${ticked.length > MAX_TICKED_ITEMS ? ` (+${ticked.length - MAX_TICKED_ITEMS} more)` : ''}`,
    )
  }

  for (const sectionName of ['Summary', 'Done']) {
    const section = document.sections.find(candidate => candidate.name === sectionName)

    if (section !== undefined && section.body !== '' && section.body !== NOTHING_TO_RECORD) {
      lines.push(`  - ${sectionName}: ${truncate(section.body, MAX_EXCERPT_CHARS)}`)
    }
  }

  return lines.join('\n')
}

const summarizeObservedDocument = ({ doc, entries }: ObservedDocument, kinds: KindsMap): string => {
  const progress = documentProgress(doc, kinds)
  const flags = [
    progress === undefined ? '' : `[${progress.done}/${progress.total}]`,
    doc.replacedBy === undefined ? '' : `(replaced by ${doc.replacedBy})`,
    doc.isArchived ? '(archived)' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const lines = [
    `- \`#${doc.kind}:${doc.id}\` (${doc.project}): ${doc.title}${flags ? ` ${flags}` : ''}`,
    `  - File: \`${doc.path}\``,
  ]

  if (doc.fields.cwd) {
    lines.push(`  - Cwd: \`${doc.fields.cwd}\``)
  }

  for (const entry of entries) {
    const described = entry.changes.map(change => truncate(change, MAX_ITEM_CHARS)).join('; ')
    lines.push(`  - Observed (${entry.at}, approximate): ${described}`)
  }

  return lines.join('\n')
}

export const collectDay = (dayInput?: string): string => {
  const day = dayInput ?? todayLocalDate()

  if (!isValidCalendarDay(day)) {
    throw new Error(`collect-day takes a valid day formatted YYYY-MM-DD, got: ${day}`)
  }

  const kinds = allKinds()
  const allDocs = listDocuments()
  const goalsDoc = allDocs.find(doc => doc.kind === 'goals' && isActive(doc))
  const goalHeadings = extractGoalHeadings(goalsDoc)
  const activeDayDocs = allDocs.filter(doc => doc.kind === 'day' && isActive(doc))
  const existingDayDoc =
    activeDayDocs.find(doc => doc.title.startsWith(day)) ??
    activeDayDocs.find(doc => !LEADING_DAY_PATTERN.test(doc.title) && doc.id.startsWith(`${day}-`))
  const dayDocs = allDocs.filter(
    doc => doc.id.startsWith(`${day}-`) && !EXCLUDED_DAY_DOC_KINDS.has(doc.kind),
  )
  const olderChangedDocs = allDocs
    .filter(doc => !doc.id.startsWith(`${day}-`) && !EXCLUDED_DAY_DOC_KINDS.has(doc.kind))
    .map(doc => ({
      doc,
      entries: readChanges(doc).filter(
        entry =>
          typeof entry?.at === 'string' &&
          entry.at.startsWith(day) &&
          Array.isArray(entry.changes) &&
          entry.changes.length > 0,
      ),
    }))
    .filter(({ entries }) => entries.length > 0)
  const parkedItems = listParked({ includeDone: true }).filter(item => item.text.startsWith(day))
  const candidateCwds = [
    process.cwd(),
    ...dayDocs.map(doc => doc.fields.cwd).filter(Boolean),
    ...olderChangedDocs.map(({ doc }) => doc.fields.cwd).filter(Boolean),
  ]
  const gitResult = collectGitCommits(day, candidateCwds)
  const ghResult = collectGitHubActivity(day)
  const notChecked = [...gitResult.notChecked, ...ghResult.notChecked]

  const sections: string[] = []

  sections.push(`# Day collection: ${day}`)

  // Goals
  if (goalsDoc === undefined) {
    sections.push('## Goals\n\nNone.')
  } else {
    const period = goalsDoc.sections.find(section => section.name === 'Period')?.body
    const goalLines = [
      `- Document: \`#goals:${goalsDoc.id}\` (\`${goalsDoc.path}\`)${period ? ` — ${period}` : ''}`,
      ...goalHeadings.map(heading => `- ### ${heading}`),
    ]
    sections.push(`## Goals\n\n${goalLines.join('\n')}`)
  }

  // Existing day record
  if (existingDayDoc === undefined) {
    sections.push('## Existing day record\n\nNone.')
  } else {
    sections.push(
      `## Existing day record\n\n- \`#day:${existingDayDoc.id}\`: ${existingDayDoc.title}\n- File: \`${existingDayDoc.path}\``,
    )
  }

  // Workdesk docs
  if (dayDocs.length === 0) {
    sections.push('## Workdesk documents\n\nNone.')
  } else {
    sections.push(`## Workdesk documents\n\n${dayDocs.map(doc => summarizeDayDocument(doc, kinds)).join('\n')}`)
  }

  // Observed changes on older documents
  if (olderChangedDocs.length === 0) {
    sections.push('## Observed changes on older documents\n\nNone.')
  } else {
    sections.push(
      `## Observed changes on older documents\n\n_Observed changes from the change log (approximate dates based on file modification time)._\n\n${olderChangedDocs.map(item => summarizeObservedDocument(item, kinds)).join('\n')}`,
    )
  }

  // Parked items
  if (parkedItems.length === 0) {
    sections.push('## Parked items\n\nNone.')
  } else {
    sections.push(
      `## Parked items\n\n${parkedItems.map(item => `- [${item.isDone ? 'x' : ' '}] ${item.text}`).join('\n')}`,
    )
  }

  // Git commits
  if (gitResult.commits.length === 0) {
    sections.push('## Git commits\n\nNone.')
  } else {
    sections.push(
      `## Git commits\n\n${gitResult.commits.map(({ repo, shortHash, subject }) => `- [${repo}] \`${shortHash}\` ${subject}`).join('\n')}`,
    )
  }

  // GitHub activity
  if (ghResult.checked) {
    const formatPrLine = (pr: Record<string, unknown>, includeState: boolean): string => {
      const repo = isRecord(pr.repository) && typeof pr.repository.nameWithOwner === 'string'
        ? pr.repository.nameWithOwner
        : ''
      const prefix = includeState
        ? `PR authored (${pr.state === undefined || pr.state === null ? 'OPEN' : String(pr.state)})`
        : 'PR reviewed'
      return `- ${prefix}: ${repo}#${String(pr.number)} ${String(pr.title)} ${String(pr.url)}`
    }

    const ghLines = [
      ...ghResult.prsAuthored.map(pr => formatPrLine(pr, true)),
      ...ghResult.prsReviewed.map(pr => formatPrLine(pr, false)),
      ...ghResult.commits.map(commit => {
        const repo = isRecord(commit.repository)
          ? (commit.repository.fullName ?? commit.repository.nameWithOwner ?? '')
          : ''
        const message = isRecord(commit.commit) ? String(commit.commit.message ?? '').split('\n')[0] : ''
        return `- Commit: ${String(repo)} \`${String(commit.sha ?? '').slice(0, 7)}\` ${message} ${String(commit.url ?? '')}`.trim()
      }),
    ]
    sections.push(`## GitHub activity\n\n${ghLines.length === 0 ? 'None.' : ghLines.join('\n')}`)
  }

  // Not checked
  sections.push(`## Not checked\n\n${notChecked.length === 0 ? 'None.' : notChecked.map(line => `- ${line}`).join('\n')}`)

  return `${sections.join('\n\n')}\n`
}

const dayOfRecord = (document: DocumentRecord): string | undefined =>
  LEADING_DAY_PATTERN.exec(document.title)?.[1] ?? LEADING_DAY_PATTERN.exec(document.id)?.[1]

const appendListLine = (items: ListItem[], rawLine: string): void => {
  const line = rawLine.trimEnd()
  const match = TOP_LEVEL_ITEM_PATTERN.exec(line)

  if (match !== null) {
    items.push({ text: match[1].trim(), subLines: [] })
  } else if (INDENTED_LINE_PATTERN.test(line)) {
    const last = items.at(-1)

    if (last !== undefined) {
      last.subLines.push(line)
    }
  }
}

const parseWorkByGoal = (body: string | undefined): Map<string, ListItem[]> => {
  const groups = new Map<string, ListItem[]>()

  if (!body || body === NOTHING_TO_RECORD) {
    return groups
  }

  let currentItems: ListItem[] | undefined

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trimEnd()
    const headingMatch = SUBHEADING_PATTERN.exec(line.trim())

    if (headingMatch !== null) {
      const currentGoal = headingMatch[1].trim()
      currentItems = groups.get(currentGoal)

      if (currentItems === undefined) {
        currentItems = []
        groups.set(currentGoal, currentItems)
      }
      continue
    }

    if (currentItems !== undefined) {
      appendListLine(currentItems, line)
    }
  }

  return groups
}

const parseBullets = (body: string | undefined): ListItem[] => {
  if (!body || body === NOTHING_TO_RECORD) {
    return []
  }

  const items: ListItem[] = []

  for (const rawLine of body.split('\n')) {
    appendListLine(items, rawLine)
  }

  return items
}

const formatDigestItem = (day: string, { text, subLines }: ListItem): string => [`- ${day}: ${text}`, ...subLines].join('\n')

const parseUtcDate = (day: string): Date => {
  const [year, month, date] = day.split('-').map(Number)

  return new Date(Date.UTC(year, month - 1, date))
}

const formatUtcDate = (moment: Date): string => {
  const twoDigits = (value: number): string => String(value).padStart(2, '0')

  return [moment.getUTCFullYear(), twoDigits(moment.getUTCMonth() + 1), twoDigits(moment.getUTCDate())].join('-')
}

const findWeekdayGaps = (
  rangeStart: string | undefined,
  rangeEnd: string | undefined,
  recordedDays: Set<string>,
): string[] => {
  if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) {
    return []
  }

  const gaps: string[] = []
  const cursor = parseUtcDate(rangeStart)
  const end = parseUtcDate(rangeEnd)

  while (cursor <= end) {
    const dayOfWeek = cursor.getUTCDay()
    const formatted = formatUtcDate(cursor)

    if (dayOfWeek >= 1 && dayOfWeek <= 5 && !recordedDays.has(formatted)) {
      gaps.push(`${formatted} (${WEEKDAY_NAMES[dayOfWeek]})`)
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  return gaps
}

export const digestDays = ({ since, until }: DigestDaysOptions = {}): string => {
  if (since !== undefined && !isValidCalendarDay(since)) {
    throw new Error(`--since must be a valid date formatted YYYY-MM-DD, got: ${since}`)
  }
  if (until !== undefined && !isValidCalendarDay(until)) {
    throw new Error(`--until must be a valid date formatted YYYY-MM-DD, got: ${until}`)
  }

  const allDocs = listDocuments()
  const goalsDoc = allDocs.find(doc => doc.kind === 'goals' && isActive(doc))
  const goalOrder = extractGoalHeadings(goalsDoc)
  const dayRecords = allDocs
    .filter(doc => doc.kind === 'day' && isActive(doc))
    .flatMap(doc => {
      const day = dayOfRecord(doc)

      return day !== undefined &&
        isValidCalendarDay(day) &&
        (since === undefined || day >= since) &&
        (until === undefined || day <= until)
        ? [{ doc, day }]
        : []
    })
    .sort((one, other) => one.day.localeCompare(other.day))

  const byGoal = new Map<string, string[]>(goalOrder.map(goal => [goal, []]))
  const otherWork: string[] = []
  const recordedDays = new Set<string>()

  for (const { doc, day } of dayRecords) {
    recordedDays.add(day)

    const workSection = doc.sections.find(section => section.name === 'Work by goal')
    const goalGroups = parseWorkByGoal(workSection?.body)

    for (const [goal, items] of goalGroups.entries()) {
      let bucket = byGoal.get(goal)

      if (bucket === undefined) {
        bucket = []
        byGoal.set(goal, bucket)
      }
      for (const item of items) {
        bucket.push(formatDigestItem(day, item))
      }
    }

    const otherSection = doc.sections.find(section => section.name === 'Other work')

    for (const item of parseBullets(otherSection?.body)) {
      otherWork.push(formatDigestItem(day, item))
    }
  }

  const rangeStart = since ?? dayRecords[0]?.day
  const rangeEnd = until ?? dayRecords.at(-1)?.day
  const weekdayGaps = findWeekdayGaps(rangeStart, rangeEnd, recordedDays)
  const heading =
    rangeStart !== undefined && rangeEnd !== undefined
      ? `# Day digest (${rangeStart} to ${rangeEnd})`
      : '# Day digest'

  const output = [heading, `Days recorded: ${dayRecords.length}`]

  if (goalsDoc !== undefined) {
    output.push(`Goals document: \`#goals:${goalsDoc.id}\` (\`${goalsDoc.path}\`)`)
  }

  // Work by goal
  if (byGoal.size === 0) {
    output.push('## Work by goal\n\nNone.')
  } else {
    const goalBlocks = [...byGoal.entries()].map(
      ([goal, bullets]) => `### ${goal}\n\n${bullets.length === 0 ? 'None.' : bullets.join('\n')}`,
    )
    output.push(`## Work by goal\n\n${goalBlocks.join('\n\n')}`)
  }

  // Other work
  output.push(`## Other work\n\n${otherWork.length === 0 ? 'None.' : otherWork.join('\n')}`)

  // Weekday gaps
  output.push(
    `## Weekday gaps\n\n${weekdayGaps.length === 0 ? 'None.' : weekdayGaps.map(gap => `- ${gap}`).join('\n')}`,
  )

  return `${output.join('\n\n')}\n`
}
