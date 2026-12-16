import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export const NOTHING_TO_RECORD = 'None.'
const WORK_TITLE_GUIDANCE = '<Short title naming the work>'
const MAX_TITLE_LENGTH = 100
const MAX_SLUG_LENGTH = 50

const TITLE_LINE_PATTERN = /^#\s+(.*)$/
const SECTION_LINE_PATTERN = /^##(?!#)\s*(.*)$/
const CODE_FENCE_PATTERN = /^(```|~~~)/
const PLACEHOLDER_PATTERN = /^<.*>$/
const FIRST_NUMBERED_ITEM_PATTERN = /^1\.\s/
const MISWRITTEN_NOTHING_TO_RECORD_PATTERN = /^([-*+]\s+)?None\.?$/
const FRONT_MATTER_PATTERN = /^---\n([\s\S]*?)\n---\n?/
const FRONT_MATTER_FIELD_PATTERN = /^([a-z_]+): (.*)$/
const SAFE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/
const ONLY_DOTS_PATTERN = /^\.+$/

const claudeDir = () => join(homedir(), '.claude')
const workdeskRootDir = () => process.env.CLAUDE_WORKDESK_DIR || join(claudeDir(), 'workdesk')

export const KINDS = {
  handoff: {
    label: 'Handoff',
    pluralLabel: 'Handoffs',
    command: '/handoff:save',
    commandPurpose: 'saves a handoff of the session',
    rootDir: () => process.env.CLAUDE_HANDOFFS_DIR || join(claudeDir(), 'handoffs'),
  },
  log: {
    label: 'Work log',
    pluralLabel: 'Work logs',
    command: '/workdesk:log',
    commandPurpose: 'writes a work log of the session',
    rootDir: () => join(workdeskRootDir(), 'logs'),
    titleGuidance: WORK_TITLE_GUIDANCE,
    sections: [
      {
        name: 'Summary',
        guidance: '<Two to four sentences: what was asked for, what came of it, and where it stands now.>',
      },
      {
        name: 'Done',
        guidance:
          '<Bullets: each finished item with its evidence (the commit, the pull request, or the command and its result), or the words not verified.>',
      },
      {
        name: 'To do',
        guidance: '<Numbered list in the order to do it: each piece of work that remains, and what done looks like for it.>',
        isNumbered: true,
      },
      {
        name: 'Decisions',
        guidance: '<Bullets: each choice with its reason and who made it.>',
      },
      {
        name: 'Blockers and open questions',
        guidance: '<Bullets: what the work waits on, and who can unblock it.>',
      },
      {
        name: 'References',
        guidance: '<Bullets: the commits, pull requests, tickets, files and links a reader may want to open.>',
      },
    ],
  },
  plan: {
    label: 'Plan',
    pluralLabel: 'Plans',
    command: '/workdesk:plan',
    commandPurpose: 'plans a piece of work',
    rootDir: () => join(workdeskRootDir(), 'plans'),
    titleGuidance: WORK_TITLE_GUIDANCE,
    sections: [
      {
        name: 'Goal',
        guidance: '<What is wanted and why, and what done looks like.>',
      },
      {
        name: 'Background',
        guidance: '<Bullets: what exists today and each fact or constraint the plan rests on, with where it was read.>',
      },
      {
        name: 'Scope',
        guidance: '<Bullets: what is in, and what is deliberately left out.>',
      },
      {
        name: 'Approach',
        guidance: '<The chosen way in a few sentences, then each alternative set aside with its reason.>',
      },
      {
        name: 'Steps',
        guidance:
          '<Numbered list in the order to do it. Each step is one bounded piece of work, with what done looks like and a time estimate.>',
        isNumbered: true,
      },
      {
        name: 'Risks',
        guidance: '<Bullets: what could go wrong, how it would show, and what to do then.>',
      },
      {
        name: 'Checks',
        guidance: '<Bullets: how the finished work is verified: each command or test, and the result to expect.>',
      },
      {
        name: 'Open questions',
        guidance: '<Bullets: what needs an answer, who can give it, and the assumption made until then.>',
      },
    ],
  },
  ticket: {
    label: 'Ticket',
    pluralLabel: 'Tickets',
    command: '/workdesk:ticket',
    commandPurpose: 'drafts a Shortcut ticket',
    rootDir: () => join(workdeskRootDir(), 'tickets'),
    titleGuidance: '<Story name: the outcome wanted, in a few words>',
    sections: [
      {
        name: 'Story type',
        guidance: '<One word: feature, bug or chore.>',
        isAttribute: true,
        allowed: { pattern: /^(feature|bug|chore)$/, description: 'feature, bug or chore' },
      },
      {
        name: 'Description',
        guidance:
          '<Markdown as it will be pasted into Shortcut: the context, what is wanted, and the acceptance criteria. For a bug: the steps to reproduce, what was expected and what happened.>',
      },
      { name: 'Team', guidance: '<The team that owns the story.>', isAttribute: true },
      {
        name: 'Workflow state',
        guidance: '<The workflow and the state the story starts in.>',
        isAttribute: true,
      },
      { name: 'Epic', guidance: '<The epic the story belongs to.>', isAttribute: true },
      { name: 'Iteration', guidance: '<The iteration the story is planned for.>', isAttribute: true },
      {
        name: 'Estimate',
        guidance: '<A whole number of points.>',
        isAttribute: true,
        allowed: { pattern: /^(\d+|None\.)$/, description: 'a whole number of points, or None.' },
      },
      {
        name: 'Owners',
        guidance: '<Bullets: each person who will do the work.>',
        isAttribute: true,
        isPlainList: true,
      },
      { name: 'Requester', guidance: '<The person who asked for the story.>', isAttribute: true },
      {
        name: 'Followers',
        guidance: '<Bullets: each person to keep informed.>',
        isAttribute: true,
        isPlainList: true,
      },
      { name: 'Labels', guidance: '<Bullets: one label on each line.>', isAttribute: true, isPlainList: true },
      {
        name: 'Custom fields',
        guidance: '<Bullets: one field on each line, as Field: value, such as Priority: High.>',
        isAttribute: true,
        isPlainList: true,
      },
      {
        name: 'Due date',
        guidance: '<The date, written YYYY-MM-DD.>',
        isAttribute: true,
        allowed: { pattern: /^(\d{4}-\d{2}-\d{2}|None\.)$/, description: 'a date written YYYY-MM-DD, or None.' },
      },
      {
        name: 'Tasks',
        guidance: '<Checklist: one task on each line, written - [ ] task.>',
        isPlainList: true,
      },
      {
        name: 'Story links',
        guidance: '<Bullets: one on each line, as blocks, is blocked by, duplicates or relates to, then the story.>',
        isPlainList: true,
      },
      { name: 'External links', guidance: '<Bullets: one URL on each line.>', isPlainList: true },
    ],
  },
}

export const SAVABLE_KINDS = Object.keys(KINDS).filter(kind => KINDS[kind].sections !== undefined)

export const isKind = name => Object.hasOwn(KINDS, name ?? '')

export const renderTemplate = kind => {
  const { titleGuidance, sections } = KINDS[kind]

  return [`# ${titleGuidance}`, ...sections.map(section => `\n## ${section.name}\n\n${section.guidance}`)].join('\n') + '\n'
}

export const parseDocument = markdown => {
  const parsed = {
    firstLine: undefined,
    title: undefined,
    strayLines: [],
    extraTitleLines: [],
    sections: [],
    isCodeFenceLeftOpen: false,
  }
  let currentSection

  const noteContent = line => {
    if (currentSection === undefined) {
      parsed.strayLines.push(line)
    } else {
      currentSection.contentLines.push(line)
    }
  }

  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trimEnd()
    const isCodeFenceLine = CODE_FENCE_PATTERN.test(line)
    const isBlank = line === ''
    const isFirstLine = parsed.firstLine === undefined && !isBlank

    if (isFirstLine) {
      parsed.firstLine = line
      parsed.title = TITLE_LINE_PATTERN.exec(line)?.[1].trim()
    }
    if (isFirstLine && parsed.title !== undefined) {
      continue
    }
    if (parsed.isCodeFenceLeftOpen || isCodeFenceLine) {
      if (!parsed.isCodeFenceLeftOpen) {
        noteContent(line)
      }
      if (isCodeFenceLine) {
        parsed.isCodeFenceLeftOpen = !parsed.isCodeFenceLeftOpen
      }
      currentSection?.lines.push(line)
      continue
    }

    const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

    if (sectionName !== undefined) {
      currentSection = { name: sectionName, lines: [], contentLines: [] }
      parsed.sections.push(currentSection)
    } else if (TITLE_LINE_PATTERN.test(line)) {
      parsed.extraTitleLines.push(line)
    } else {
      currentSection?.lines.push(line)
      if (!isBlank) {
        noteContent(line)
      }
    }
  }

  return {
    ...parsed,
    sections: parsed.sections.map(({ name, lines, contentLines }) => ({
      name,
      contentLines,
      body: lines.join('\n').trim(),
    })),
  }
}

const findSectionProblems = (section, sectionLayout) => {
  const { name, contentLines, body } = section
  const [firstContentLine] = contentLines
  const miswrittenNothingToRecord = contentLines.find(
    line => line !== NOTHING_TO_RECORD && MISWRITTEN_NOTHING_TO_RECORD_PATTERN.test(line),
  )
  const placeholder = contentLines.find(line => PLACEHOLDER_PATTERN.test(line))
  const startsWithNothingToRecord =
    firstContentLine === NOTHING_TO_RECORD || firstContentLine === miswrittenNothingToRecord

  if (firstContentLine === undefined) {
    return [`empty section: ## ${name} (write ${NOTHING_TO_RECORD} when there is nothing to record)`]
  }

  return [
    ...(contentLines.includes(NOTHING_TO_RECORD) && contentLines.length > 1
      ? [`## ${name} says ${NOTHING_TO_RECORD} and also has other content, keep one or the other`]
      : []),
    ...(miswrittenNothingToRecord !== undefined
      ? [`write ${NOTHING_TO_RECORD} on a line of its own in ## ${name}, found: ${miswrittenNothingToRecord}`]
      : []),
    ...(sectionLayout?.isNumbered && !startsWithNothingToRecord && !FIRST_NUMBERED_ITEM_PATTERN.test(firstContentLine)
      ? [`## ${name} must be a numbered list starting with 1. (or ${NOTHING_TO_RECORD})`]
      : []),
    ...(placeholder !== undefined ? [`placeholder left in ## ${name}: ${placeholder}`] : []),
    ...(sectionLayout?.allowed !== undefined && placeholder === undefined && !sectionLayout.allowed.pattern.test(body)
      ? [`## ${name} must be ${sectionLayout.allowed.description}`]
      : []),
  ]
}

const findSectionSetProblems = (foundNames, requiredNames) => {
  const countOf = name => foundNames.filter(foundName => foundName === name).length
  const problems = [
    ...requiredNames.filter(name => countOf(name) === 0).map(name => `missing section: ## ${name}`),
    ...requiredNames.filter(name => countOf(name) > 1).map(name => `repeated section: ## ${name}`),
    ...foundNames.filter(name => !requiredNames.includes(name)).map(name => `unknown section: ## ${name}`),
  ]
  const isOutOfOrder = requiredNames.some((name, position) => foundNames[position] !== name)

  return problems.length === 0 && isOutOfOrder
    ? ['sections are out of order, keep the order of the layout below']
    : problems
}

export const findLayoutProblems = (kind, parsed) => {
  const layout = KINDS[kind]
  const { firstLine, title } = parsed

  if (firstLine === undefined) {
    return [`the ${kind} is empty`]
  }

  return [
    ...(title === undefined ? [`the first line must be the title, written as: # ${layout.titleGuidance}`] : []),
    ...(title !== undefined && title.length > MAX_TITLE_LENGTH
      ? [`title is longer than ${MAX_TITLE_LENGTH} characters`]
      : []),
    ...(title !== undefined && PLACEHOLDER_PATTERN.test(title) ? [`placeholder left in the title: ${title}`] : []),
    ...(parsed.strayLines.length > 0
      ? [`text between the title and ## ${layout.sections[0].name} is not allowed: ${parsed.strayLines[0]}`]
      : []),
    ...parsed.extraTitleLines.map(line => `only one title line is allowed, found another: ${line}`),
    ...parsed.sections.flatMap(section =>
      findSectionProblems(
        section,
        layout.sections.find(sectionLayout => sectionLayout.name === section.name),
      ),
    ),
    ...(parsed.isCodeFenceLeftOpen ? ['a code fence is never closed'] : []),
    ...findSectionSetProblems(
      parsed.sections.map(section => section.name),
      layout.sections.map(section => section.name),
    ),
  ]
}

const runGit = (...gitArguments) => {
  const ran = spawnSync('git', gitArguments, { encoding: 'utf8' })

  return ran.status === 0 ? ran.stdout.trim() : ''
}

const repositoryDirOf = gitCommonDir =>
  basename(gitCommonDir).startsWith('.') ? dirname(gitCommonDir) : gitCommonDir.replace(/\.git$/, '')

export const resolveProjectName = () => {
  const gitCommonDir = runGit('rev-parse', '--git-common-dir')
  const projectDir =
    gitCommonDir === '' ? realpathSync(process.cwd()) : repositoryDirOf(realpathSync(resolve(gitCommonDir)))

  return basename(projectDir).replace(/[^A-Za-z0-9._-]/g, '-')
}

const slugify = (title, fallback) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '') || fallback

const describeMoment = moment => {
  const twoDigits = number => String(number).padStart(2, '0')
  const date = [moment.getFullYear(), twoDigits(moment.getMonth() + 1), twoDigits(moment.getDate())].join('-')
  const time = [moment.getHours(), moment.getMinutes(), moment.getSeconds()].map(twoDigits)
  const minutesAheadOfUtc = -moment.getTimezoneOffset()
  const offset = [Math.floor(Math.abs(minutesAheadOfUtc) / 60), Math.abs(minutesAheadOfUtc) % 60].map(twoDigits).join('')

  return {
    createdAt: `${date}T${time.join(':')}${minutesAheadOfUtc < 0 ? '-' : '+'}${offset}`,
    fileTimestamp: `${date}-${time.join('')}`,
  }
}

const writeToUnusedPath = (pathWithoutExtension, fileText) => {
  for (let copyNumber = 1; ; copyNumber += 1) {
    const candidatePath = `${pathWithoutExtension}${copyNumber === 1 ? '' : `-${copyNumber}`}.md`

    try {
      writeFileSync(candidatePath, fileText, { flag: 'wx' })

      return candidatePath
    } catch (failure) {
      if (failure.code !== 'EEXIST') {
        throw failure
      }
    }
  }
}

export const saveDocument = (kind, markdown) => {
  const body = markdown.replace(/\r/g, '').replace(/^\s*\n/, '')
  const parsed = parseDocument(body)
  const problems = findLayoutProblems(kind, parsed)

  if (problems.length > 0) {
    return { problems }
  }

  const project = resolveProjectName()
  const projectDir = join(KINDS[kind].rootDir(), project)
  const { createdAt, fileTimestamp } = describeMoment(new Date())
  const frontMatter = [
    '---',
    `title: ${JSON.stringify(parsed.title)}`,
    `project: ${project}`,
    `branch: ${runGit('rev-parse', '--git-dir') === '' ? 'none' : runGit('branch', '--show-current') || 'detached'}`,
    `commit: ${runGit('rev-parse', '--short', 'HEAD') || 'none'}`,
    `created: ${createdAt}`,
    `cwd: ${realpathSync(process.cwd())}`,
    '---',
  ].join('\n')

  mkdirSync(projectDir, { recursive: true })
  const path = writeToUnusedPath(
    join(projectDir, `${fileTimestamp}-${slugify(parsed.title, kind)}`),
    `${frontMatter}\n\n${body}`,
  )

  return { problems, path, project, id: basename(path, '.md') }
}

const unquoteFrontMatterValue = value => {
  if (!value.startsWith('"')) {
    return value
  }
  try {
    return JSON.parse(value)
  } catch {
    return value.slice(1, -1)
  }
}

const splitFrontMatter = fileText => {
  const [frontMatter, fieldLines = ''] = FRONT_MATTER_PATTERN.exec(fileText) ?? ['']

  return {
    fields: Object.fromEntries(
      fieldLines.split('\n').flatMap(line => {
        const [, name, value] = FRONT_MATTER_FIELD_PATTERN.exec(line) ?? []

        return name === undefined ? [] : [[name, unquoteFrontMatterValue(value)]]
      }),
    ),
    body: fileText.slice(frontMatter.length),
  }
}

const isSafeName = name => SAFE_NAME_PATTERN.test(name) && !ONLY_DOTS_PATTERN.test(name)

const listFolderNames = folderDir =>
  existsSync(folderDir)
    ? readdirSync(folderDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && isSafeName(entry.name))
        .map(entry => entry.name)
    : []

const listDocumentIds = projectDir =>
  existsSync(projectDir)
    ? readdirSync(projectDir, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.md') && isSafeName(entry.name))
        .map(entry => basename(entry.name, '.md'))
    : []

export const readDocument = (kind, project, id) => {
  if (!isKind(kind) || !isSafeName(project) || !isSafeName(id)) {
    return undefined
  }

  const path = join(KINDS[kind].rootDir(), project, `${id}.md`)

  if (!existsSync(path)) {
    return undefined
  }

  const { fields, body } = splitFrontMatter(readFileSync(path, 'utf8').replace(/\r/g, ''))
  const parsed = parseDocument(body)

  return {
    kind,
    project,
    id,
    path,
    fields,
    title: fields.title ?? parsed.title ?? id,
    sections: parsed.sections,
  }
}

export const listDocuments = ({ kind, project } = {}) =>
  Object.keys(KINDS)
    .filter(listedKind => kind === undefined || listedKind === kind)
    .flatMap(listedKind =>
      listFolderNames(KINDS[listedKind].rootDir())
        .filter(listedProject => project === undefined || listedProject === project)
        .flatMap(listedProject =>
          listDocumentIds(join(KINDS[listedKind].rootDir(), listedProject)).flatMap(
            id => readDocument(listedKind, listedProject, id) ?? [],
          ),
        ),
    )
    .sort((earlier, later) => later.id.localeCompare(earlier.id))
