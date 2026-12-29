import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { answerFor, isRawAnswer, readAnswers } from './answers.mjs'
import {
  gitCommonDirOf,
  projectNameOf,
  removedFolderOfSession,
  resolveProjectDir,
  resolveProjectName,
  runGitInProject,
} from './projects.mjs'
import {
  HOME_FOLDER_NAMES,
  PROJECTS_FOLDER_NAME,
  chooseOwnerName,
  createPlacer,
  homeDirOfOwnerFile,
  isInSharedFolder,
  listDocumentFiles,
  listFolderNamesInHomes,
  ownerNameOf,
  usualFilesOf,
} from './places.mjs'

export { resolveProjectName }

export const NOTHING_TO_RECORD = 'None.'
export const IMAGE_CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}
const LAYOUT_FILE_NAME = 'layout.json'
const LAYOUTS_FOLDER_NAME = '.layouts'
export const RAW_FOLDER_NAME = 'Raw'
const MAX_TITLE_LENGTH = 100
const MAX_SLUG_LENGTH = 50

const TITLE_LINE_PATTERN = /^#\s+(.*)$/
export const SECTION_LINE_PATTERN = /^##(?!#)\s*(.*)$/
export const CODE_FENCE_PATTERN = /^\s*(`{3,}|~{3,})/
const CODE_FENCE_CLOSING_PATTERN = /^\s*(`{3,}|~{3,})\s*$/

export const createFenceTracker = () => {
  let activeFence

  return {
    step(line) {
      if (activeFence === undefined) {
        const match = CODE_FENCE_PATTERN.exec(line)

        if (match !== null) {
          const fence = match[1]
          const rest = line.slice(match[0].length)

          if (fence[0] !== '`' || !rest.includes('`')) {
            activeFence = { char: fence[0], length: fence.length }
            return { isFenceLine: true, isInFence: true }
          }
        }

        return { isFenceLine: false, isInFence: false }
      }

      const closeMatch = CODE_FENCE_CLOSING_PATTERN.exec(line)

      if (closeMatch !== null && closeMatch[1][0] === activeFence.char && closeMatch[1].length >= activeFence.length) {
        activeFence = undefined
        return { isFenceLine: true, isInFence: false }
      }

      return { isFenceLine: false, isInFence: true }
    },
    isOpen() {
      return activeFence !== undefined
    },
  }
}

const requireRevision = (path, expectedRevision) => {
  if (expectedRevision !== undefined && revisionOf(path) !== expectedRevision) {
    throw new Error('The plan changed since it was reviewed. Review its current revision before marking verification.')
  }
}

export const writeFileAtomic = (filePath, content, expectedRevision) => {
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`

  try {
    writeFileSync(tempPath, content)
    requireRevision(filePath, expectedRevision)
    renameSync(tempPath, filePath)
  } catch (error) {
    try {
      rmSync(tempPath, { force: true })
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error
  }
}
// Code, a link's address, an image, a tag, a reference, an address and a path stop working when backticks go into them.
// A path may hold spaces when it ends in a file type.
const KEPT_AS_WRITTEN_IN_BODY_PATTERN =
  /(`+)[^`].*?\1(?!`)|!\[(?:\[[^\]]*\]|[^[\]])*\]\([^)]*\)|\]\((?:<[^>]*>|[^)]*)\)|\[[^\]]*\](?!\()|<[^>]+>|#[a-z][a-z0-9-]*:[a-z0-9-]+|[a-z][a-z0-9+.-]*:\/\/\S+|(?<![\p{L}\p{N}_./~])(?:~|\/[^\s/]+)\/[^`"|]*?\.[a-z][a-z0-9]{1,4}(?![\p{L}\p{N}_/-])/giu
const LINK_DEFINITION_PATTERN = /^\s*\[[^\]]+\]:/
const QUOTE_LINE_PATTERN = /^\s*(?:[-*+]\s+)?>/
const INDENTED_CODE_PATTERN = /^(?: {4}|\t)(?!\s*(?:[-*+]|\d+[.)])\s)/
const PLACEHOLDER_PATTERN = /^<.*>$/
const FIRST_NUMBERED_ITEM_PATTERN = /^1\.\s/
const CHECKLIST_ITEM_PATTERN = /^[-*+]\s+\[[ xX]\]\s/
const UNTICKED_ITEM_PATTERN = /^[-*+]\s+\[ \]\s/
const NUMBERED_STEP_PATTERN = /^[-*+]\s+\[[ xX]\]\s+(\d+)[.)]\s/
const TASK_NUMBER_PATTERN = /^\d+[.)]\s+/
const TOP_LEVEL_LIST_ITEM_PATTERN = /^([-*+]|\d+[.)])\s+(.*)$/
const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/
const UNORDERED_LIST_MARKER_PATTERN = /^( *)[*+](\s+)/
const BACKTICKED_REFERENCE_PATTERN = /(?<!`)`(#([a-z][a-z0-9-]*):([a-z0-9-]+))`(?!`)/g
const IMAGE_OR_INLINE_CODE_PATTERN =
  /(`+)[^\n]*?\1|!\[((?:\[[^\]\n]*\]|[^[\]\n])*)\]\((<[^>\n]+>(?:\s+"[^"\n]*")?|[^)\n]+)\)/g
const IMAGE_TITLE_PATTERN = /\s+"[^"]*"$/
const ANGLE_BRACKETED_PATTERN = /^<(.*)>$/
const WEB_IMAGE_PATTERN = /^(https?:|data:|\/\/)/i
const NAMED_IMAGE_PATTERNS = [
  /`([^`\n]+)`/g,
  /\]\(<?([^)>\n]+)>?\)/g,
  /([^\s`()[\]<>"'|]+\.(?:png|jpe?g|gif|webp))\b/gi,
]
const REPOSITORY_ITEM_PATTERN = /^[-*+]\s+`([A-Za-z0-9._ -]+)`/
const WORDS_LOWER_CASE_IN_A_TITLE = new Set(
  'a an and as at but by for from in into nor of on or per the to via vs with'.split(' '),
)
const WORD_KEPT_AS_WRITTEN_PATTERN = /[\p{Lu}\d`/_@]|\p{L}\.\p{L}/u
const DEPENDS_ON_PATTERN = /\bdepends on:\**\s*([^;.]*)/i
const NAMES_ANOTHER_DOCUMENT_PATTERN = /#[a-z]/
const STEP_NUMBERS_PATTERN = /\bsteps?\s+\d+(?:(?:\s*(?:,|and|&|to|-|–)\s*)+\d+)*/gi
const STEP_RANGE_PATTERN = /(\d+)\s*(?:to|-|–)\s*(\d+)/gi
const STEP_THAT_CHANGES_NOTHING_PATTERN =
  /^[*_]*((?:read|review|investigate|explore|understand|research|study|examine|inspect|analy[sz]e|consider|decide|determine|identify|think|learn|look|figure out|find out|familiari[sz]e)(?![\w-]))/i
const DONE_WHEN_PATTERN = /\bdone when\b/i
const READ_DETAIL_PATTERN = /^\s+[-*+]\s+\**read:/i
const NAMED_FILE_PATTERN = /`((?:[^\s`/~<>*{}:]+\/)+[^\s`/<>*{}:]+\.[A-Za-z0-9]+)(?::\d+(?:-\d+)?)?`/g
const SECTION_EMPHASES = ['lead', 'attention', 'reference']
const MISWRITTEN_NOTHING_TO_RECORD_PATTERN = /^([-*+]\s+)?None\.?$/
const FRONT_MATTER_PATTERN = /^---\n([\s\S]*?)\n---\n?/
const RAW_FRONT_MATTER_PATTERN = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/
const FRONT_MATTER_FIELD_PATTERN = /^([a-z_]+): (.*)$/
const SAFE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/
const KIND_FOLDER_NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9 ._-]*$/
const NOT_IN_KIND_FOLDER_NAME_PATTERN = /[^A-Za-z0-9 ._-]+/g
const ONLY_DOTS_PATTERN = /^\.+$/
const ID_TIMESTAMP_PREFIX_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}/

export const revisionOf = path => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16)
const bodyRevisionOf = body => createHash('sha256').update(body).digest('hex').slice(0, 16)
export const verifiedCommitOf = ({ fields, bodyRevision }) =>
  fields.verified_revision === undefined || fields.verified_revision === bodyRevision ? fields.verified_commit : undefined

export const canReplace = (replacesId, id) => {
  if (replacesId === undefined || replacesId === id) {
    return false
  }
  const replacesTs = ID_TIMESTAMP_PREFIX_PATTERN.exec(replacesId)?.[0]
  const idTs = ID_TIMESTAMP_PREFIX_PATTERN.exec(id)?.[0]

  return replacesTs !== undefined && idTs !== undefined
    ? replacesTs <= idTs
    : replacesId.localeCompare(id) < 0
}

export const workdeskRootDir = () => process.env.CLAUDE_WORKDESK_DIR || join(homedir(), 'Documents', 'Workdesk')

const HANDOFF_LAYOUT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'layouts', 'handoff.json')

const BUILT_IN_KINDS = {
  handoff: {
    ...JSON.parse(readFileSync(HANDOFF_LAYOUT_FILE, 'utf8')),
    legacyDirs: () => [process.env.CLAUDE_HANDOFFS_DIR || join(workdeskRootDir(), 'Handoffs')],
  },
}

const isFilledText = value => typeof value === 'string' && value.trim() !== ''
const isTextOrAbsent = value => value === undefined || typeof value === 'string'

const isPattern = source => {
  try {
    return isFilledText(source) && new RegExp(source) !== undefined
  } catch {
    return false
  }
}

export const readLayout = layoutPath => {
  const layout = JSON.parse(readFileSync(layoutPath, 'utf8'))
  const isUsable =
    isFilledText(layout?.kind) &&
    isSafeName(layout.kind) &&
    !layout.kind.startsWith('.') &&
    [layout.label, layout.pluralLabel, layout.titleGuidance].every(isFilledText) &&
    [layout.tone, layout.command, layout.commandPurpose, layout.titleLabel, layout.attributesLabel, layout.notice].every(
      isTextOrAbsent,
    ) &&
    (layout.filedUnder === undefined || (isFilledText(layout.filedUnder) && isSafeName(layout.filedUnder))) &&
    Array.isArray(layout.sections) &&
    layout.sections.length > 0 &&
    layout.sections.every(
      section =>
        isFilledText(section?.name) &&
        isFilledText(section.guidance) &&
        (section.emphasis === undefined || SECTION_EMPHASES.includes(section.emphasis)) &&
        (section.allowed === undefined ||
          (isFilledText(section.allowed?.description) && isPattern(section.allowed.pattern))),
    )

  if (!isUsable) {
    throw new Error(
      'a layout names a kind that is a plain folder name, a label, a pluralLabel, a titleGuidance, and sections that each have a name and guidance. Its filedUnder, when it has one, is a plain folder name',
    )
  }

  return layout
}

const readStoredLayout = layoutFile => {
  try {
    return readLayout(layoutFile)
  } catch {
    return undefined
  }
}

const storedLayoutFileOf = kind => join(workdeskRootDir(), LAYOUTS_FOLDER_NAME, `${kind}.json`)

export const storeLayout = layout => {
  const layoutFile = storedLayoutFileOf(layout.kind)
  const text = `${JSON.stringify(layout, null, 2)}\n`

  if (readFileOrNothing(layoutFile)?.toString() !== text) {
    mkdirSync(dirname(layoutFile), { recursive: true })
    writeFileAtomic(layoutFile, text)
  }
}

/** Whether the layout in a file is also in the folder that keeps the layouts now. */
export const isLayoutStoredFor = layoutFile => {
  const kind = readStoredLayout(layoutFile)?.kind

  return kind !== undefined && existsSync(storedLayoutFileOf(kind))
}

/** Brings the layouts of the kinds that have documents up to date with those of the plugin. */
export const refreshLayouts = layouts => {
  const kinds = allKinds()
  // A folder whose layout was lost still has the name of its kind.
  const inHomes = listFolderNamesInHomes(layouts.filter(layout => layout.hasRawFolder === true).map(folderNameOf))
  const hasFolder = layout => inHomes.has(folderNameOf(layout)) || existsSync(join(workdeskRootDir(), folderNameOf(layout)))

  layouts
    .filter(layout => !Object.hasOwn(BUILT_IN_KINDS, layout.kind) && (isKind(layout.kind, kinds) || hasFolder(layout)))
    .forEach(storeLayout)
}

const describeFolderName = folderName => {
  const words = folderName.replace(/[-_.]+/g, ' ')

  return words.charAt(0).toUpperCase() + words.slice(1)
}

const readStoredLayouts = () => {
  const layoutsDir = join(workdeskRootDir(), LAYOUTS_FOLDER_NAME)

  return existsSync(layoutsDir)
    ? readdirSync(layoutsDir)
        .filter(name => name.endsWith('.json'))
        .flatMap(name => readStoredLayout(join(layoutsDir, name)) ?? [])
    : []
}

// The layouts of the kinds, and the folders that held a kind before each document had a home.
const describeKinds = () => {
  const builtInDirs = Object.values(BUILT_IN_KINDS).flatMap(kind => kind.legacyDirs())
  const found = new Map(
    readStoredLayouts().map(layout => [layout.kind, { folderName: folderNameOf(layout), layout, legacyDirs: [] }]),
  )
  const kindOfFolder = new Map([...found].flatMap(([kind, { folderName }]) => [[folderName, kind], [kind, kind]]))
  const folderNames = listFolderNames(workdeskRootDir(), KIND_FOLDER_NAME_PATTERN).filter(
    folderName =>
      ![RAW_FOLDER_NAME, ...HOME_FOLDER_NAMES].includes(folderName) &&
      !builtInDirs.includes(join(workdeskRootDir(), folderName)),
  )

  for (const folderName of folderNames) {
    const kindDir = join(workdeskRootDir(), folderName)
    const layoutBeside = readStoredLayout(join(kindDir, LAYOUT_FILE_NAME))
    const kind = layoutBeside?.kind ?? kindOfFolder.get(folderName) ?? folderName.toLowerCase().replaceAll(' ', '-')
    const known = found.get(kind)

    found.set(kind, {
      folderName: known?.folderName ?? folderName,
      layout: known?.layout ?? layoutBeside ?? {},
      legacyDirs: [...(known?.legacyDirs ?? []), kindDir],
    })
  }

  return [...found]
    .filter(([kind]) => !Object.hasOwn(BUILT_IN_KINDS, kind))
    .sort(([, one], [, other]) => one.folderName.localeCompare(other.folderName))
    .map(([kind, { folderName, layout, legacyDirs }]) => [
      kind,
      {
        label: describeFolderName(folderName),
        pluralLabel: describeFolderName(folderName),
        ...layout,
        legacyDirs: () => legacyDirs,
      },
    ])
}

export const allKinds = () => ({
  ...BUILT_IN_KINDS,
  ...Object.fromEntries(describeKinds()),
})

export const folderNameOf = layout => {
  const words = layout.pluralLabel
    .replace(NOT_IN_KIND_FOLDER_NAME_PATTERN, ' ')
    .split(' ')
    .filter(word => word !== '')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

  return KIND_FOLDER_NAME_PATTERN.test(words) && !ONLY_DOTS_PATTERN.test(words) ? words : layout.kind
}

export const isKind = (name, kinds = allKinds()) => Object.hasOwn(kinds, name ?? '')

export const renderTemplate = ({ titleGuidance, sections }) =>
  [`# ${titleGuidance}`, ...sections.map(section => `\n## ${section.name}\n\n${section.guidance}`)].join('\n') + '\n'

export const parseDocument = markdown => {
  const parsed = {
    firstLine: undefined,
    title: undefined,
    strayLines: [],
    extraTitleLines: [],
    sections: [],
    isCodeFenceLeftOpen: false,
  }
  const fences = createFenceTracker()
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
    const { isFenceLine, isInFence } = fences.step(line)
    const isBlank = line === ''
    const isFirstLine = parsed.firstLine === undefined && !isBlank

    if (isFirstLine) {
      parsed.firstLine = line
      parsed.title = TITLE_LINE_PATTERN.exec(line)?.[1].trim()
    }
    if (isFirstLine && parsed.title !== undefined) {
      continue
    }
    if (isFenceLine || isInFence) {
      if (isFenceLine && isInFence) {
        noteContent(line)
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

  parsed.isCodeFenceLeftOpen = fences.isOpen()

  return {
    ...parsed,
    sections: parsed.sections.map(({ name, lines, contentLines }) => ({
      name,
      contentLines,
      body: lines.join('\n').trim(),
    })),
  }
}

const stepsNamedIn = (text, stepCount) => {
  const namedSteps = text.match(STEP_NUMBERS_PATTERN) ?? []
  const writtenSteps = namedSteps.flatMap(steps => steps.match(/\d+/g).map(Number))
  const ranges = namedSteps.flatMap(steps =>
    Array.from(steps.matchAll(STEP_RANGE_PATTERN), ([, first, last]) => [Number(first), Number(last)]),
  )
  const stepsInRanges = Array.from({ length: stepCount }, (_, position) => position + 1).filter(step =>
    ranges.some(([first, last]) => first <= step && step <= last),
  )

  return [...new Set([...writtenSteps, ...stepsInRanges])].sort((one, other) => one - other)
}

export const stepDependenciesOf = ({ contentLines }) => {
  const stepCount = contentLines.filter(line => CHECKLIST_ITEM_PATTERN.test(line)).length
  const dependencies = {}
  let stepNumber = 0

  for (const line of contentLines) {
    if (CHECKLIST_ITEM_PATTERN.test(line)) {
      stepNumber += 1
    }
    const [, dependencyText = ''] = DEPENDS_ON_PATTERN.exec(line) ?? []
    const neededSteps = NAMES_ANOTHER_DOCUMENT_PATTERN.test(dependencyText) ? [] : stepsNamedIn(dependencyText, stepCount)

    if (stepNumber > 0 && neededSteps.length > 0) {
      dependencies[stepNumber] = [...(dependencies[stepNumber] ?? []), ...neededSteps]
    }
  }

  return dependencies
}

const findDependencyLoop = dependencies => {
  const stepsWithoutLoop = new Set()
  const findLoopFrom = (step, stepsBefore) => {
    if (stepsBefore.includes(step)) {
      return [...stepsBefore.slice(stepsBefore.indexOf(step)), step]
    }
    if (stepsWithoutLoop.has(step)) {
      return undefined
    }
    for (const neededStep of dependencies[step] ?? []) {
      const loop = findLoopFrom(neededStep, [...stepsBefore, step])

      if (loop !== undefined) {
        return loop
      }
    }
    stepsWithoutLoop.add(step)

    return undefined
  }

  for (const step of Object.keys(dependencies).map(Number)) {
    const loop = findLoopFrom(step, [])

    if (loop !== undefined) {
      return loop
    }
  }

  return undefined
}

export const stepsOf = ({ contentLines }) =>
  contentLines.reduce((steps, line) => {
    if (CHECKLIST_ITEM_PATTERN.test(line)) {
      const text = line.replace(CHECKLIST_ITEM_PATTERN, '').replace(TASK_NUMBER_PATTERN, '')

      return [...steps, { number: steps.length + 1, isDone: !UNTICKED_ITEM_PATTERN.test(line), text, lines: [line] }]
    }
    steps.at(-1)?.lines.push(line)

    return steps
  }, [])

const findStepOrderProblems = (section, dependencies) => {
  const isUnticked = number => stepsOf(section)[number - 1]?.isDone === false

  return Object.entries(dependencies).flatMap(([step, neededSteps]) =>
    neededSteps
      .filter(neededStep => neededStep > Number(step) && isUnticked(Number(step)) && isUnticked(neededStep))
      .map(
        neededStep =>
          `step ${step} in ## ${section.name} depends on step ${neededStep}, which is further down: put step ${neededStep} above step ${step}, and number the steps again`,
      ),
  )
}

const findUnreadyStepProblems = section =>
  stepsOf(section)
    .filter(step => !step.isDone)
    .flatMap(({ number, text, lines }) => {
      const verb = STEP_THAT_CHANGES_NOTHING_PATTERN.exec(text)?.[1]

      return [
        ...(verb === undefined
          ? []
          : [
              `step ${number} in ## ${section.name} starts with "${verb}", which changes nothing: do it now, before you save, and write the step as what it makes or changes`,
            ]),
        ...(lines.some(line => DONE_WHEN_PATTERN.test(line))
          ? []
          : [`step ${number} in ## ${section.name} does not say how to tell that it is done: add - Done when: under it`]),
      ]
    })

const findDependencyProblems = section => {
  const { name, contentLines } = section
  const stepCount = contentLines.filter(line => CHECKLIST_ITEM_PATTERN.test(line)).length
  const dependencies = stepDependenciesOf(section)
  const problems = Object.entries(dependencies).flatMap(([step, neededSteps]) =>
    neededSteps.flatMap(neededStep => {
      if (neededStep === Number(step)) {
        return [`step ${step} in ## ${name} depends on itself: correct its Depends on:`]
      }

      return neededStep >= 1 && neededStep <= stepCount
        ? []
        : [`step ${step} in ## ${name} depends on step ${neededStep}, which is not there: correct its Depends on:`]
    }),
  )

  if (problems.length > 0) {
    return problems
  }

  const loop = findDependencyLoop(dependencies)

  return loop === undefined
    ? findStepOrderProblems(section, dependencies)
    : [`steps in ## ${name} wait for each other, so none of them can start: ${loop.join(' needs ')}. Correct their Depends on:`]
}

const findStepNumberProblems = ({ name, contentLines }) =>
  contentLines
    .filter(line => CHECKLIST_ITEM_PATTERN.test(line))
    .flatMap((line, position) => {
      const writtenNumber = NUMBERED_STEP_PATTERN.exec(line)?.[1]

      return writtenNumber === undefined || Number(writtenNumber) === position + 1
        ? []
        : [
            `step ${position + 1} in ## ${name} is numbered ${writtenNumber}: number the steps 1, 2, 3 from the top, and correct each Depends on: and each step number in another section`,
          ]
    })

const isNumberedChecklist = sectionLayout => sectionLayout?.isChecklist === true && sectionLayout.isNumbered === true

const numberSteps = (layout, markdown) => {
  const numberedNames = layout.sections.filter(isNumberedChecklist).map(section => section.name)
  const fences = createFenceTracker()
  let isInNumberedChecklist = false
  let stepNumber = 0

  return markdown
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      if (isFenceLine || isInFence) {
        return line
      }

      const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

      if (sectionName !== undefined) {
        isInNumberedChecklist = numberedNames.includes(sectionName)
        stepNumber = 0
        return line
      }
      if (!isInNumberedChecklist || !CHECKLIST_ITEM_PATTERN.test(line)) {
        return line
      }
      stepNumber += 1

      return NUMBERED_STEP_PATTERN.test(line)
        ? line
        : line.replace(CHECKLIST_ITEM_PATTERN, checkbox => `${checkbox}${stepNumber}. `)
    })
    .join('\n')
}

const findRepositoryListProblems = ({ name, contentLines }) => {
  const items = contentLines.filter(line => TOP_LEVEL_LIST_ITEM_PATTERN.test(line))

  return items.length > 0 && items.every(line => REPOSITORY_ITEM_PATTERN.test(line))
    ? []
    : [
        `## ${name} must start each item with the name of the repository's main folder in backticks, such as - \`acme-api\`: what it does (or ${NOTHING_TO_RECORD})`,
      ]
}

const repositoriesNamedIn = (sections, layoutSections = []) => {
  const listNames = layoutSections.filter(section => section.isRepositoryList).map(section => section.name)

  return sections
    .filter(section => listNames.includes(section.name))
    .flatMap(section => section.contentLines)
    .flatMap(line => REPOSITORY_ITEM_PATTERN.exec(line)?.[1] ?? [])
    .map(projectNameOf)
}

const findSectionProblems = (section, sectionLayout) => {
  const { name, contentLines, body } = section
  const [firstContentLine] = contentLines
  const miswrittenNothingToRecord = contentLines.find(
    line => line !== NOTHING_TO_RECORD && MISWRITTEN_NOTHING_TO_RECORD_PATTERN.test(line),
  )
  const placeholder = contentLines.find(line => PLACEHOLDER_PATTERN.test(line))
  const topLevelItems = contentLines.filter(line => TOP_LEVEL_LIST_ITEM_PATTERN.test(line))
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
    ...(sectionLayout?.isNumbered &&
    !sectionLayout.isChecklist &&
    !startsWithNothingToRecord &&
    !FIRST_NUMBERED_ITEM_PATTERN.test(firstContentLine)
      ? [`## ${name} must be a numbered list starting with 1. (or ${NOTHING_TO_RECORD})`]
      : []),
    ...(sectionLayout?.isChecklist &&
    !startsWithNothingToRecord &&
    !(topLevelItems.length > 0 && topLevelItems.every(line => CHECKLIST_ITEM_PATTERN.test(line)))
      ? [`## ${name} must be a checklist: write each item as - [ ] (or ${NOTHING_TO_RECORD})`]
      : []),
    ...(sectionLayout?.isRepositoryList && !startsWithNothingToRecord && placeholder === undefined
      ? findRepositoryListProblems(section)
      : []),
    ...(isNumberedChecklist(sectionLayout) ? findStepNumberProblems(section) : []),
    ...(sectionLayout?.isChecklist ? findDependencyProblems(section) : []),
    ...(sectionLayout?.isReadyToBuild && !startsWithNothingToRecord ? findUnreadyStepProblems(section) : []),
    ...(placeholder !== undefined ? [`placeholder left in ## ${name}: ${placeholder}`] : []),
    ...(sectionLayout?.allowed !== undefined &&
    placeholder === undefined &&
    !new RegExp(`^(?:${sectionLayout.allowed.pattern})$`).test(body)
      ? [`## ${name} must be ${sectionLayout.allowed.description}`]
      : []),
  ]
}

export const toTitleCase = title => {
  const words = title.split(/((?:`[^`]*`|\S)+)/)
  const isWord = position => position % 2 === 1
  const lastPosition = words.length - 2

  return words
    .map((word, position) => {
      const startsTitle = position === 1 || words[position - 2]?.endsWith(':')
      const isSmallWord = WORDS_LOWER_CASE_IN_A_TITLE.has(word) && !startsTitle && position !== lastPosition

      return !isWord(position) || isSmallWord || WORD_KEPT_AS_WRITTEN_PATTERN.test(word)
        ? word
        : word.replace(/\p{L}/u, letter => letter.toUpperCase())
    })
    .join('')
}

const findTitleCaseProblems = ({ isTitleCased }, title) =>
  isTitleCased !== true || title === undefined || PLACEHOLDER_PATTERN.test(title) || toTitleCase(title) === title
    ? []
    : [
        `write the title in title case: # ${toTitleCase(title)}. Put a name that is always written in lower case in backticks`,
      ]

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

export const findLayoutProblems = (layout, parsed) => {
  const { firstLine, title } = parsed

  if (firstLine === undefined) {
    return [`the ${layout.kind} is empty`]
  }

  return [
    ...(title === undefined ? [`the first line must be the title, written as: # ${layout.titleGuidance}`] : []),
    ...(title !== undefined && title.length > MAX_TITLE_LENGTH
      ? [`title is longer than ${MAX_TITLE_LENGTH} characters`]
      : []),
    ...(title !== undefined && PLACEHOLDER_PATTERN.test(title) ? [`placeholder left in the title: ${title}`] : []),
    ...findTitleCaseProblems(layout, title),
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

const normalizeRepoUrl = rawUrl => {
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '')

  if (trimmed === '') {
    return ''
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(trimmed)

  if (schemeMatch !== null) {
    const [, scheme, rest] = schemeMatch

    if (scheme.toLowerCase() === 'file') {
      return `local:${rest.replace(/^localhost(?=\/)/i, '')}`
    }

    const slashIndex = rest.indexOf('/')
    const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex)
    const path = slashIndex === -1 ? '' : rest.slice(slashIndex)
    const host = authority.replace(/^[^@]*@/, '')

    return `${host}${path}`.toLowerCase()
  }

  const scpMatch = /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(trimmed)

  if (scpMatch !== null) {
    const [, host, path] = scpMatch

    return `${host}/${path.replace(/^\/+/, '')}`.toLowerCase()
  }

  return `local:${trimmed}`
}

export const resolveRepoIdentity = () => {
  const originUrl = runGit('remote', 'get-url', 'origin')
  const normalized = originUrl === '' ? '' : normalizeRepoUrl(originUrl)

  return normalized !== '' ? normalized : `local:${resolveProjectDir()}`
}

// A document that belongs to no project says nothing about the folder it was saved from.
const describeCheckout = ({ filedUnder }) => {
  if (filedUnder !== undefined) {
    return { branch: 'none', commit: 'none' }
  }

  const projectDir = resolveProjectDir()
  const removedFolder = removedFolderOfSession()

  return {
    // The branch of the main folder is not the one that the removed folder had.
    ...(removedFolder === undefined
      ? {
          branch: runGit('rev-parse', '--git-dir') === '' ? 'none' : runGit('branch', '--show-current') || 'detached',
          commit: runGit('rev-parse', '--short', 'HEAD') || 'none',
          cwd: realpathSync(process.cwd()),
        }
      : { branch: 'unknown', commit: 'unknown', cwd: removedFolder }),
    repo: resolveRepoIdentity(),
    // A worktree can be removed. Its repository is then found again by this folder.
    main_folder: gitCommonDirOf(projectDir) === undefined ? undefined : projectDir,
  }
}

/** The main folder of the repository that a removed folder belonged to, as a saved document recorded it. */
export const findSavedMainFolder = removedFolder =>
  listDocuments().find(
    ({ fields }) =>
      isAbsolute(fields.cwd ?? '') &&
      (removedFolder === fields.cwd || removedFolder.startsWith(`${fields.cwd}/`)) &&
      fields.main_folder !== undefined &&
      gitCommonDirOf(fields.main_folder) !== undefined,
  )?.fields.main_folder

const NO_BRANCH_NAMES = ['none', 'unknown', 'detached']

// The branch as it is now, or the commit once the branch is deleted.
const findRecordedVersion = ({ main_folder: mainFolder, branch, commit }) => {
  const projectDir = mainFolder !== undefined && existsSync(mainFolder) ? mainFolder : resolveProjectDir()
  const names = [
    ...(NO_BRANCH_NAMES.includes(branch) ? [] : [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]),
    ...(/^[a-f0-9]{4,64}$/.test(commit ?? '') ? [commit] : []),
  ]
  const version = names.find(
    name => runGitInProject(projectDir, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`) !== '',
  )

  return version === undefined ? undefined : { projectDir, version }
}

// Reads the files of a branch or commit without checking it out.
const isInVersion = ({ projectDir, version }, path) =>
  runGitInProject(projectDir, 'cat-file', '-t', `${version}:${path.replace(/^\.\//, '')}`) !== ''

// A step may read a file of a repository beside this one, or one that an earlier step makes.
// A document saved before gives its front matter: its files may be on a branch that is not checked out.
const findMissingFiles = (layout, sections, savedFields) => {
  const readyNames = layout.sections.filter(section => section.isReadyToBuild).map(section => section.name)
  const readySections = sections.filter(section => readyNames.includes(section.name))

  if (readySections.length === 0) {
    return []
  }

  const folders = [process.cwd(), runGit('rev-parse', '--show-toplevel') || process.cwd(), dirname(resolveProjectDir())]
  const isFromGit = savedFields?.branch !== undefined && savedFields.branch !== 'none'
  const recorded = isFromGit ? findRecordedVersion(savedFields) : undefined
  const isThere = path =>
    folders.some(folder => existsSync(join(folder, path))) || (recorded !== undefined && isInVersion(recorded, path))

  return readySections.flatMap(section => {
    const steps = stepsOf(section)

    return steps
      .filter(step => !step.isDone)
      .flatMap(({ number, lines }) => {
        const linesBefore = steps.slice(0, number - 1).flatMap(step => step.lines)
        const isMadeBefore = path => linesBefore.some(line => !READ_DETAIL_PATTERN.test(line) && line.includes(path))
        const filesToRead = lines
          .filter(line => READ_DETAIL_PATTERN.test(line))
          .flatMap(line => Array.from(line.matchAll(NAMED_FILE_PATTERN), ([, path]) => path))

        return [...new Set(filesToRead)]
          .filter(path => !isMadeBefore(path) && !isThere(path))
          .map(path => ({ number, sectionName: section.name, path, canBeChecked: !isFromGit || recorded !== undefined }))
      })
  })
}

const describeMissingFileProblems = missingFiles =>
  missingFiles
    .filter(({ canBeChecked }) => canBeChecked)
    .map(
      ({ number, sectionName, path }) =>
        `step ${number} in ## ${sectionName} reads \`${path}\`, which is not there: find the right file, and give its path from the repository root`,
    )

const describeUncheckedFiles = missingFiles =>
  missingFiles
    .filter(({ canBeChecked }) => !canBeChecked)
    .map(
      ({ number, sectionName, path }) =>
        `step ${number} in ## ${sectionName} reads \`${path}\`, which is not in this checkout, and the branch and commit the document was saved from are gone`,
    )

export const slugify = (title, fallback) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '') || fallback

export const describeMoment = moment => {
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

const writeToUnusedPath = (pathWithoutExtension, fileTextFor) => {
  // An id names one document in every folder, and two may be saved in the same second.
  const takenIds = new Set(listDocumentFiles().map(({ path }) => basename(path, '.md')))

  for (let copyNumber = 1; ; copyNumber += 1) {
    const candidatePath = `${pathWithoutExtension}${copyNumber === 1 ? '' : `-${copyNumber}`}.md`

    if (takenIds.has(basename(candidatePath, '.md'))) {
      continue
    }
    try {
      writeFileSync(candidatePath, fileTextFor(basename(candidatePath, '.md')), { flag: 'wx' })

      return candidatePath
    } catch (failure) {
      if (failure.code !== 'EEXIST') {
        throw failure
      }
    }
  }
}

export const normalizeMarkdown = markdown => {
  const stripped = markdown.replace(/\r/g, '').replace(/^(?:[ \t]*\n)+/, '')
  const fences = createFenceTracker()
  let blankRun = 0
  const lines = []

  for (const line of stripped.split('\n')) {
    const { isFenceLine, isInFence } = fences.step(line)

    if (isFenceLine) {
      blankRun = 0
      lines.push(line)
      continue
    }
    if (isInFence) {
      lines.push(line)
      continue
    }
    if (line.trim() === '') {
      blankRun += 1
      if (blankRun === 1) {
        lines.push('')
      }
      continue
    }
    blankRun = 0
    lines.push(line.replace(UNORDERED_LIST_MARKER_PATTERN, '$1-$2'))
  }

  while (lines.at(-1) === '') {
    lines.pop()
  }

  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

const nonFencedBody = body => {
  const fences = createFenceTracker()

  return body
    .split('\n')
    .filter(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      return !isFenceLine && !isInFence
    })
    .join('\n')
}

const findBacktickedReferenceProblems = (sections, project) => {
  if (!isSafeName(project ?? '')) {
    return []
  }

  return [
    ...new Set(
      sections.flatMap(section =>
        Array.from(nonFencedBody(section.body).matchAll(BACKTICKED_REFERENCE_PATTERN)).flatMap(
          ([, reference, kind, id]) =>
            findReferencedDocument(kind, project, id) === undefined
              ? []
              : [`remove backticks around \`${reference}\` in ## ${section.name} so it links to the saved document`],
        ),
      ),
    ),
  ]
}

const rewriteImages = (markdown, rewriteImage) => {
  const fences = createFenceTracker()

  return markdown
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      return isFenceLine || isInFence
        ? line
        : line.replace(IMAGE_OR_INLINE_CODE_PATTERN, (written, backticks, altText, writtenTarget) => {
            if (backticks !== undefined) {
              return written
            }
            const target = writtenTarget.trim().replace(IMAGE_TITLE_PATTERN, '').replace(ANGLE_BRACKETED_PATTERN, '$1')

            return WEB_IMAGE_PATTERN.test(target) ? written : rewriteImage({ written, altText, target })
          })
    })
    .join('\n')
}

const isImageName = name => Object.hasOwn(IMAGE_CONTENT_TYPES, extname(name).toLowerCase())

const readFileOrNothing = path => {
  try {
    return readFileSync(path)
  } catch {
    return undefined
  }
}

const chooseImageName = (path, takenNames) => {
  const extension = extname(path).toLowerCase()
  const stem = slugify(basename(path, extname(path)), 'image')
  let name = `${stem}${extension}`

  for (let copyNumber = 2; takenNames.has(name); copyNumber += 1) {
    name = `${stem}-${copyNumber}${extension}`
  }

  return name
}

const collectImages = (markdown, searchDirs, savedImagesDir) => {
  const takenNames = new Set(
    savedImagesDir !== undefined && existsSync(savedImagesDir) ? readdirSync(savedImagesDir) : [],
  )
  const problems = new Set()
  const newImages = new Map()
  const shownPictures = []

  rewriteImages(markdown, ({ written, altText, target }) => {
    if (altText.trim() === '') {
      problems.add(`say what the image shows between the square brackets: ${written}`)
    }
    if (!isImageName(target)) {
      problems.add(`${target} is not an image Workdesk shows (${Object.keys(IMAGE_CONTENT_TYPES).join(', ')})`)
      return written
    }
    if (newImages.has(target)) {
      return written
    }

    const [found] = searchDirs
      .map(dir => resolve(dir, target))
      .flatMap(path => {
        const bytes = readFileOrNothing(path)

        return bytes === undefined ? [] : [{ path, bytes }]
      })

    if (found === undefined) {
      problems.add(
        `there is no image file at ${target}. Give the full path of a file that can be read, inside < > when the path has brackets in it`,
      )
      return written
    }
    shownPictures.push(found.bytes)
    if (dirname(found.path) !== savedImagesDir) {
      const name = chooseImageName(found.path, takenNames)
      takenNames.add(name)
      newImages.set(target, { name, bytes: found.bytes })
    }

    return written
  })

  return {
    problems: [...problems],
    newImages: [...newImages.values()],
    shownPictures,
    linkFrom: id =>
      rewriteImages(markdown, ({ written, altText, target }) =>
        newImages.has(target) ? `![${altText}](${id}/${newImages.get(target).name})` : written,
      ),
  }
}

const isKeptInGit = path => runGit('-C', dirname(path), 'ls-files', '--error-unmatch', basename(path)) !== ''

const findCitedImageProblems = (layout, sections, shownPictures) => {
  const rawSourceNames = layout.sections.filter(section => section.isRawSource).map(section => section.name)
  const isShown = path => {
    const bytes = readFileOrNothing(path)

    return bytes === undefined || shownPictures.some(picture => picture.equals(bytes))
  }

  return sections.filter(section => !rawSourceNames.includes(section.name)).flatMap(({ name, body }) => {
    const text = rewriteImages(nonFencedBody(body), () => '')
    const namedImages = new Set(
      NAMED_IMAGE_PATTERNS.flatMap(pattern => Array.from(text.matchAll(pattern), ([, named]) => named.trim())).filter(
        isImageName,
      ),
    )

    return [...namedImages]
      .filter(named => {
        const path = resolve(named.replace(/^~(?=\/)/, homedir()))

        return !isShown(path) && !isKeptInGit(path)
      })
      .map(
        named =>
          `## ${name} names the picture ${named} and does not show it. Put it in on a line of its own: ![What the screenshot shows](${named})`,
      )
  })
}

const writeImages = (imagesDir, images) => {
  if (images.length === 0) {
    return
  }
  mkdirSync(imagesDir, { recursive: true })
  images.forEach(({ name, bytes }) => writeFileSync(join(imagesDir, name), bytes))
}

export const imagesDirOf = documentPath => documentPath.replace(/\.md$/, '')

export const findSavedImage = (document, name) => {
  const path = join(imagesDirOf(document.path), name)

  return isSafeName(name) && isImageName(name) && existsSync(path) ? path : undefined
}

export const listSavedImages = (document, markdown) => {
  const images = new Map()

  rewriteImages(markdown, ({ written, target }) => {
    const [folderName, name, ...deeper] = target.split('/')
    const path = folderName === document.id && name && deeper.length === 0 ? findSavedImage(document, name) : undefined

    if (path !== undefined) {
      images.set(target, { target, name, path })
    }

    return written
  })

  return [...images.values()]
}

const folderForNew = ({ layout, project, sections, owner, ownerName, replaced, checkout }) => {
  const kinds = allKinds()

  if (ownerName !== undefined) {
    return (
      (replaced === undefined ? undefined : homeDirOfOwnerFile(replaced.path)) ??
      join(workdeskRootDir(), folderNameOf(layout), ownerName)
    )
  }
  const document = {
    kind: layout.kind,
    project,
    id: 'new',
    fields: { ...checkout, ...(owner === 'none' ? {} : { belongs_to: owner }) },
    repositories: repositoriesNamedIn(sections, layout.sections),
  }

  return dirname(createPlacer(listDocuments(), { ...kinds, [layout.kind]: { ...kinds[layout.kind], ...layout } }).pathOf(document))
}

export const saveDocument = (layout, markdown, replacedIdOrFile, draft, { isCheckoutKept = false, belongsTo } = {}) => {
  const body = numberSteps(layout, normalizeMarkdown(markdown))
  const parsed = parseDocument(body)
  const project = layout.filedUnder ?? resolveProjectName()
  const replacedId = replacedIdOrFile === undefined ? undefined : basename(replacedIdOrFile, '.md')
  const replaced = replacedId === undefined ? undefined : readDocument(layout.kind, project, replacedId)
  // A picture may still be named as it was in an earlier document of the project.
  const images = collectImages(body, [
    ...(replaced === undefined ? [] : [dirname(replaced.path)]),
    join(workdeskRootDir(), PROJECTS_FOLDER_NAME, project, folderNameOf(layout)),
    ...(allKinds()[layout.kind]?.legacyDirs() ?? []).map(legacyDir => join(legacyDir, project)),
    process.cwd(),
  ])
  const keptFields = isCheckoutKept ? replaced?.fields : undefined
  const missingFiles = findMissingFiles(layout, parsed.sections, keptFields)
  const problems = [
    ...findLayoutProblems(layout, parsed),
    ...findBacktickedReferenceProblems(parsed.sections, project),
    ...images.problems,
    ...findCitedImageProblems(layout, parsed.sections, images.shownPictures),
    ...describeMissingFileProblems(missingFiles),
    ...(replacedId !== undefined && replaced === undefined
      ? [`--replaces names no ${layout.kind} saved for ${project}: ${replacedId}. Give the whole id, which is the name of its file without .md`]
      : []),
  ]

  if (problems.length > 0) {
    return { problems }
  }

  const { createdAt, fileTimestamp } = describeMoment(new Date())
  const { branch = 'none', commit = 'none', cwd, repo, main_folder: mainFolder } = keptFields ?? describeCheckout(layout)
  // What replaces a document belongs where that one did, unless the save says otherwise.
  const owner = belongsTo ?? replaced?.fields.belongs_to ?? 'none'
  storeLayout(layout)
  // The folder of an epic or a tool has its name, which every later version keeps.
  const ownerName =
    layout.hasRawFolder !== true ? undefined : replaced === undefined ? chooseOwnerName(layout, parsed.title) : ownerNameOf(replaced)
  const folderDir = folderForNew({ layout, project, sections: parsed.sections, owner, ownerName, replaced, checkout: { branch, main_folder: mainFolder } })
  const frontMatterFor = id => [
    '---',
    `title: ${JSON.stringify(parsed.title)}`,
    `kind: ${layout.kind}`,
    `id: ${id}`,
    `project: ${project}`,
    `branch: ${branch}`,
    `commit: ${commit}`,
    `created: ${createdAt}`,
    ...(cwd === undefined ? [] : [`cwd: ${cwd}`]),
    ...(repo === undefined ? [] : [`repo: ${repo}`]),
    ...(mainFolder === undefined ? [] : [`main_folder: ${mainFolder}`]),
    ...(owner === 'none' ? [] : [`belongs_to: ${owner}`]),
    ...(ownerName === undefined ? [] : [`raw_folder: ${ownerName}`]),
    ...(replaced === undefined ? [] : [`replaces: ${replaced.id}`]),
    ...(draft === undefined ? [] : [`plan_draft: ${draft.token}`]),
    '---',
  ].join('\n')

  mkdirSync(folderDir, { recursive: true })
  const idBase = `${fileTimestamp}-${slugify(parsed.title, layout.kind)}`
  const fileTextFor = id => `${frontMatterFor(id)}\n\n${images.linkFrom(id)}`
  let path
  if (draft === undefined) {
    path = writeToUnusedPath(join(folderDir, idBase), fileTextFor)
  } else {
    const id = draft.reserve(idBase)
    path = join(folderDir, `${id}.md`)
    draft.publish(path, fileTextFor(id))
  }
  writeImages(imagesDirOf(path), images.newImages)

  return {
    problems,
    warnings: describeUncheckedFiles(missingFiles),
    path,
    project,
    id: basename(path, '.md'),
    replacedPath: replaced?.path,
  }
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

export const splitFrontMatter = fileText => {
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

const toChecklistItem = line => {
  const itemText = TOP_LEVEL_LIST_ITEM_PATTERN.exec(line)?.[2]

  return itemText === undefined || CHECKLIST_ITEM_PATTERN.test(line) ? line : `- [ ] ${itemText}`
}

const stripBacktickedReferences = (line, project) =>
  isSafeName(project ?? '')
    ? line.replace(BACKTICKED_REFERENCE_PATTERN, (match, reference, kind, id) =>
        findReferencedDocument(kind, project, id) === undefined ? match : reference,
      )
    : line

export const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A linked worktree has a .git file, and its folder is named after a branch, so only a folder counts.
const isRepositoryDir = folderDir =>
  ['.git', '.bare'].some(name => statSync(join(folderDir, name), { throwIfNoEntry: false })?.isDirectory() === true)

// A title often names a repository that has no document yet. It is usually beside one that has.
const repositoriesBesideThoseOf = documents => {
  const savedFromDirs = new Set([process.cwd(), ...documents.flatMap(({ fields }) => fields.cwd ?? [])])
  const repositoryDirs = [...savedFromDirs]
    .filter(folderDir => isAbsolute(folderDir))
    .map(folderDir => resolveProjectDir(folderDir))
    .filter(isRepositoryDir)

  return [...new Set(repositoryDirs.map(repositoryDir => dirname(repositoryDir)))].flatMap(parentDir =>
    listFolderNames(parentDir).filter(name => isRepositoryDir(join(parentDir, name))),
  )
}

export const knownMultiSegmentProjectNames = (documents = listDocuments()) =>
  [
    ...new Set([
      ...documents.flatMap(document => [
        ...(document.project !== undefined && document.project !== 'Workdesk' ? [document.project] : []),
        ...document.repositories,
      ]),
      ...repositoriesBesideThoseOf(documents),
    ]),
  ]
    .filter(name => /[-_]/.test(name))
    .sort((a, b) => b.length - a.length)

const backtickProjectNamesInTitle = (title, projectNames) => {
  if (projectNames.length === 0) {
    return title
  }
  const canonicalByLower = new Map(projectNames.map(name => [name.toLowerCase(), name]))
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_\`-])(${projectNames.map(escapeRegExp).join('|')})(?![A-Za-z0-9_\`-])`,
    'gi',
  )

  return title
    .split(/(`[^`]*`)/)
    .map((part, position) =>
      position % 2 === 1
        ? part
        : part.replace(pattern, match => `\`${canonicalByLower.get(match.toLowerCase()) ?? match}\``),
    )
    .join('')
}

const projectNamePatternInBody = projectNames =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_\`/\\\\.@:=$~#+-])(?:${projectNames.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_\`/\\\\@=#+-]|[.:][\\p{L}\\p{N}_])`,
    'giu',
  )

const createBodyBackticker = projectNames => {
  if (projectNames.length === 0) {
    return line => line
  }
  const canonicalByLower = new Map(projectNames.map(name => [name.toLowerCase(), name]))
  const namePattern = projectNamePatternInBody(projectNames)

  return line => {
    // A backtick with no partner on its line belongs to code that runs over several lines.
    const isInLongerCode = line.replace(KEPT_AS_WRITTEN_IN_BODY_PATTERN, '').includes('`')

    if (
      isInLongerCode ||
      [LINK_DEFINITION_PATTERN, QUOTE_LINE_PATTERN, INDENTED_CODE_PATTERN].some(pattern => pattern.test(line))
    ) {
      return line
    }
    const kept = [...line.matchAll(KEPT_AS_WRITTEN_IN_BODY_PATTERN)].map(({ index, 0: text }) => [
      index,
      index + text.length,
    ])

    return line.replace(namePattern, (match, position) =>
      kept.some(([start, end]) => position >= start && position < end)
        ? match
        : `\`${canonicalByLower.get(match.toLowerCase()) ?? match}\``,
    )
  }
}

// These are values to copy or to match exactly, or say where a raw file is.
const isKeptAsWritten = section =>
  section.isPlainList === true || section.isRawSource === true || section.allowed !== undefined

const tidyFile = (layout, filePath, { projectNames = [], project } = {}) => {
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const prefix = fileText.slice(0, fileText.length - body.length)
  const checklistNames = layout.sections.filter(section => section.isChecklist).map(section => section.name)
  const keptSectionNames = layout.sections.filter(isKeptAsWritten).map(section => section.name)
  const backtickProjectNames = createBodyBackticker(projectNames)
  const fences = createFenceTracker()
  let isInChecklist = false
  let isInKeptSection = false
  let hasSeenSection = false
  let hasSeenTitle = false
  let newTitle
  const tidiedLines = body.split('\n').map(line => {
    const { isFenceLine, isInFence } = fences.step(line)

    if (isFenceLine || isInFence) {
      return line
    }

    const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

    if (sectionName !== undefined) {
      hasSeenSection = true
      isInChecklist = checklistNames.includes(sectionName)
      isInKeptSection = keptSectionNames.includes(sectionName)
      return line
    }

    if (!hasSeenSection && !hasSeenTitle && projectNames.length > 0) {
      const titleMatch = TITLE_LINE_PATTERN.exec(line)

      if (titleMatch !== null) {
        hasSeenTitle = true
        const rawTitle = titleMatch[1].trim()
        const rewrittenTitle = backtickProjectNamesInTitle(rawTitle, projectNames)

        if (rewrittenTitle !== rawTitle) {
          newTitle = rewrittenTitle
          return `# ${rewrittenTitle}`
        }
      }
    }

    const withChecklist = isInChecklist ? toChecklistItem(line) : line

    const withReferences = stripBacktickedReferences(withChecklist, project)

    return hasSeenSection && !isInKeptSection ? backtickProjectNames(withReferences) : withReferences
  })
  const normalizedBody = numberSteps(layout, normalizeMarkdown(tidiedLines.join('\n')))
  const leadingGap = prefix === '' ? '' : prefix.endsWith('\n') ? '\n' : '\n\n'
  const tidiedBody = `${leadingGap}${normalizedBody}`
  const titledPrefix =
    newTitle !== undefined && fields.title !== undefined
      ? prefix.replace(/^title: .*$/m, () => `title: ${JSON.stringify(newTitle)}`)
      : prefix
  // Formatting changes nothing that was verified, so a mark that was valid stays valid.
  const nextPrefix =
    fields.verified_revision === bodyRevisionOf(body)
      ? titledPrefix.replace(/^verified_revision: .*$/m, `verified_revision: ${bodyRevisionOf(tidiedBody)}`)
      : titledPrefix
  const isChanged = tidiedBody !== body || nextPrefix !== prefix

  if (isChanged) {
    writeFileSync(filePath, nextPrefix + tidiedBody)
    invalidateDocumentCache(filePath)
  }

  return { isChanged, problems: findLayoutProblems(layout, parseDocument(tidiedBody)) }
}

// A replaced or archived document is a record, and stays as it was.
export const tidyDocuments = (layout, options = {}) => {
  const documents = options.documents ?? listDocuments()
  const projectNames = options.projectNames ?? knownMultiSegmentProjectNames(documents)

  return documents
    .filter(document => document.kind === layout.kind && isActive(document))
    .sort((earlier, later) => later.id.localeCompare(earlier.id))
    .map(({ path, project }) => ({ path, ...tidyFile(layout, path, { projectNames, project }) }))
}

export const tasksOf = body => {
  const fences = createFenceTracker()

  return body.split('\n').flatMap(line => {
    const { isFenceLine, isInFence } = fences.step(line.trimEnd())

    if (isFenceLine || isInFence) {
      return []
    }
    const [writtenMark, , mark] = TASK_LINE_PATTERN.exec(line) ?? []

    return mark === undefined
      ? []
      : [{ text: line.slice(writtenMark.length).trim(), isDone: mark !== ' ' }]
  })
}

export const withoutTaskNumber = text => text.replace(TASK_NUMBER_PATTERN, '')

export const withoutTaskMarks = body => {
  const fences = createFenceTracker()

  return body
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line.trimEnd())

      return isFenceLine || isInFence ? line : line.replace(TASK_LINE_PATTERN, '$1 $3')
    })
    .join('\n')
}

export const progressOf = body => {
  const tasks = tasksOf(body)

  return { done: tasks.filter(task => task.isDone).length, total: tasks.length }
}

export const documentProgress = (document, kinds = allKinds()) => {
  const checklistNames = new Set(
    (kinds[document.kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const counts = document.sections
    .filter(section => checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD)
    .map(section => progressOf(section.body))
  const done = counts.reduce((sum, item) => sum + item.done, 0)
  const total = counts.reduce((sum, item) => sum + item.total, 0)

  return total === 0 ? undefined : { done, total }
}

export const setTaskDone = (kind, project, id, { sectionNumber, taskNumber, isDone }) => {
  const document = readDocument(kind, project, id)

  if (document === undefined) {
    return undefined
  }

  const fileText = readFileSync(document.path, 'utf8')
  const lines = fileText.split('\n')
  const bodyStart = (RAW_FRONT_MATTER_PATTERN.exec(fileText)?.[0] ?? '').length
  const fences = createFenceTracker()
  let lineStart = 0
  let currentSectionNumber = -1
  let currentTaskNumber = 0

  for (const [position, line] of lines.entries()) {
    const isInBody = lineStart >= bodyStart
    lineStart += line.length + 1

    if (!isInBody) {
      continue
    }
    const { isFenceLine, isInFence } = fences.step(line.trimEnd())
    if (isFenceLine || isInFence) {
      continue
    }
    if (SECTION_LINE_PATTERN.test(line.trimEnd())) {
      currentSectionNumber += 1
      currentTaskNumber = 0
      continue
    }
    if (currentSectionNumber !== sectionNumber || !TASK_LINE_PATTERN.test(line)) {
      continue
    }
    if (currentTaskNumber === taskNumber) {
      const wantedMark = isDone ? 'x' : ' '
      const [, , currentMark] = TASK_LINE_PATTERN.exec(line)

      if ((currentMark !== ' ') !== isDone) {
        lines[position] = line.replace(TASK_LINE_PATTERN, `$1${wantedMark}$3`)
        writeFileAtomic(document.path, lines.join('\n'))
        invalidateDocumentCache(document.path)
      }

      return readDocument(kind, project, id)
    }
    currentTaskNumber += 1
  }

  return undefined
}

export const setFrontMatterFields = (path, updates, expectedRevision) => {
  requireRevision(path, expectedRevision)
  const fileText = readFileSync(path, 'utf8').replace(/\r/g, '')
  const [frontMatter, fieldLines] = FRONT_MATTER_PATTERN.exec(fileText) ?? ['']
  const keptLines = (fieldLines?.split('\n') ?? []).filter(line => !Object.keys(updates).some(name => line.startsWith(`${name}: `)))
  const lines = [...keptLines, ...Object.entries(updates).flatMap(([name, value]) => value === undefined ? [] : [`${name}: ${value}`])]
  const newFrontMatter = lines.length === 0 ? '' : `${['---', ...lines, '---'].join('\n')}\n`

  writeFileAtomic(path, newFrontMatter + fileText.slice(frontMatter.length), expectedRevision)
  invalidateDocumentCache(path)
}

/** Writes another text under the front matter. A plan that was verified stays verified, so use it only for paths. */
export const replaceDocumentBody = (path, newBody) => {
  const fileText = readFileSync(path, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const frontMatter = fileText.slice(0, fileText.length - body.length)

  writeFileAtomic(
    path,
    (fields.verified_revision === bodyRevisionOf(body)
      ? frontMatter.replace(/^verified_revision: .*$/m, `verified_revision: ${bodyRevisionOf(newBody)}`)
      : frontMatter) + newBody,
  )
  invalidateDocumentCache(path)
}

export const setFrontMatterField = (path, name, value) => setFrontMatterFields(path, { [name]: value })

export const setArchived = (kind, project, id, isArchived) => {
  const document = readDocument(kind, project, id)

  if (document === undefined || document.isArchived === isArchived) {
    return document
  }
  setFrontMatterField(document.path, 'archived', isArchived ? describeMoment(new Date()).createdAt : undefined)

  return readDocument(kind, project, id)
}

const readForChecking = (layout, filePath) => {
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body: writtenBody } = splitFrontMatter(fileText)
  const body = numberSteps(layout, writtenBody)

  return {
    fields,
    body,
    isRenumbered: body !== writtenBody,
    frontMatter: fileText.slice(0, fileText.length - writtenBody.length),
    images: collectImages(body, [dirname(resolve(filePath))], imagesDirOf(resolve(filePath))),
  }
}

export const finishCheckedFile = (layout, filePath) => {
  const { fields, body, frontMatter, images, isRenumbered } = readForChecking(layout, filePath)
  const { title } = parseDocument(body)
  const isRenamed = fields.title !== undefined && fields.title !== title

  if (images.newImages.length > 0 || isRenumbered || isRenamed) {
    const namedFrontMatter = isRenamed
      ? frontMatter.replace(/^title: .*$/m, () => `title: ${JSON.stringify(title)}`)
      : frontMatter

    writeImages(imagesDirOf(filePath), images.newImages)
    writeFileSync(filePath, namedFrontMatter + images.linkFrom(basename(filePath, '.md')))
    invalidateDocumentCache(filePath)
  }
}

// A file without details was saved by hand, in the folder of its project.
const projectOfFile = ({ filedUnder }, filePath, fields) =>
  fields.project ?? filedUnder ?? basename(dirname(resolve(filePath)))

const findMissingFilesInFile = (layout, { sections }, fields, project) =>
  project === resolveProjectName() ? findMissingFiles(layout, sections, fields) : []

export const findProblemsInFile = (layout, filePath) => {
  const { fields, body, images } = readForChecking(layout, filePath)
  const parsed = parseDocument(body)
  const project = projectOfFile(layout, filePath, fields)

  return [
    ...findLayoutProblems(layout, parsed),
    ...findBacktickedReferenceProblems(parsed.sections, project),
    ...images.problems,
    ...findCitedImageProblems(layout, parsed.sections, images.shownPictures),
    ...describeMissingFileProblems(findMissingFilesInFile(layout, parsed, fields, project)),
  ]
}

/** What could not be checked in a file, because the branch and the commit it was saved from are gone. */
export const findWarningsInFile = (layout, filePath) => {
  const { fields, body } = readForChecking(layout, filePath)
  const project = projectOfFile(layout, filePath, fields)

  return describeUncheckedFiles(findMissingFilesInFile(layout, parseDocument(body), fields, project))
}

const listFolderNames = (folderDir, namePattern = SAFE_NAME_PATTERN) =>
  existsSync(folderDir)
    ? readdirSync(folderDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && namePattern.test(entry.name) && !ONLY_DOTS_PATTERN.test(entry.name))
        .map(entry => entry.name)
    : []

const sectionNamesOf = layout => (layout.sections ?? []).map(section => section.name)

// Only headings that fit one kind, and not the kind of the folder, say more than the folder does.
export const findKindByHeadings = (sections, folderKind, kinds) => {
  const names = sections.map(section => section.name)
  const fits = kind => {
    const wanted = sectionNamesOf(kinds[kind])

    return wanted.length > 0 && wanted.length === names.length && wanted.every(name => names.includes(name))
  }

  if (names.length === 0 || (folderKind !== undefined && fits(folderKind))) {
    return folderKind
  }
  const fitting = Object.keys(kinds).filter(fits)

  return fitting.length === 1 ? fitting[0] : folderKind
}

/** Whether the front matter says which document this is, as every document that Workdesk saved does. */
export const hasOwnDetails = ({ title, project, created, kind }) =>
  title !== undefined && isSafeName(project ?? '') && (created !== undefined || kind !== undefined)

const parsedFiles = new Map()

const readParsedFile = path => {
  const stats = statSync(path, { throwIfNoEntry: false, bigint: true })

  if (stats === undefined || !stats.isFile()) {
    parsedFiles.delete(path)
    return undefined
  }
  const mark = [stats.mtimeNs, stats.ctimeNs, stats.size, stats.ino].join(' ')
  const known = parsedFiles.get(path)

  if (known?.mark === mark) {
    return known
  }
  const { fields, body } = splitFrontMatter(readFileSync(path, 'utf8').replace(/\r/g, ''))
  const file = { mark, fields, body, parsed: parseDocument(body), documents: new Map() }

  parsedFiles.set(path, file)

  return file
}

/** Reads a file as a document. What it says about itself decides its kind and project, and its folder fills in the rest. */
export const readDocumentAt = (file, kinds = allKinds()) => {
  const { path, place, folderKind, folderProject, isOwner = false } = file
  const id = basename(path, '.md')
  const read = isSafeName(id) ? readParsedFile(path) : undefined

  if (read === undefined) {
    return undefined
  }
  const { fields, body, parsed } = read
  const isDetailed = hasOwnDetails(fields)
  const kind = isKind(fields.kind, kinds) ? fields.kind : findKindByHeadings(parsed.sections, folderKind, kinds)

  // A raw document may be any text, and one in a folder that no document belongs in may be a note.
  if (kind === undefined || ((place === 'raw' || place === 'stray') && !isDetailed)) {
    return undefined
  }
  const { filedUnder } = kinds[kind]
  const project = filedUnder ?? (isSafeName(fields.project ?? '') ? fields.project : isOwner ? undefined : folderProject)

  if (project === undefined) {
    return undefined
  }
  const isShared = isOwner && isInSharedFolder(file, fields, kinds[folderKind].filedUnder)
  const location = isShared
    ? { place: 'legacy', folderKind, folderProject }
    : { place, folderKind, folderProject, homeDir: file.homeDir, isHistory: file.isHistory === true }
  const key = JSON.stringify([kind, project, location])
  const known = read.documents.get(key)

  if (known !== undefined) {
    return known
  }
  const document = {
    kind,
    project,
    id,
    path,
    location,
    fields,
    bodyRevision: bodyRevisionOf(body),
    title: parsed.title ?? fields.title ?? id,
    replaces: canReplace(fields.replaces, id) ? fields.replaces : undefined,
    isArchived: fields.archived !== undefined,
    sections: parsed.sections,
  }

  read.documents.set(key, document)

  return document
}

const PLACES_IN_ORDER = ['home', 'legacy', 'stray', 'raw']
const byPlace = (one, other) =>
  PLACES_IN_ORDER.indexOf(one.location.place) - PLACES_IN_ORDER.indexOf(other.location.place) ||
  Number(one.location.isHistory === true) - Number(other.location.isHistory === true) ||
  one.path.localeCompare(other.path)

// A raw document that a saved one was made from stays a raw document, whatever it holds.
const isRawSourceOf = documents => {
  const sums = new Set(documents.flatMap(({ fields }) => fields.raw_sum ?? []))

  return ({ path }) => sums.has(createHash('sha256').update(readFileSync(path)).digest('hex'))
}

/**
 * Reads every file in Workdesk. `documents` holds each document once, `copies` the other files with the kind,
 * project and id of one of them, and `unsorted` the files that do not say what they are.
 */
export const readStore = (kinds = allKinds()) => {
  const files = listDocumentFiles(kinds)
  const read = files.map(file => ({ file, document: readDocumentAt(file, kinds) }))
  const answers = readAnswers()
  const isRawSource = isRawSourceOf(read.flatMap(({ document }) => document ?? []))
  const found = read
    .flatMap(({ document }) => document ?? [])
    .filter(
      document =>
        document.location.place !== 'raw' || (!isRawAnswer(answerFor(answers, document.path)) && !isRawSource(document)),
    )
    .sort(byPlace)
  const byKey = new Map()
  const copies = []

  for (const document of found) {
    const key = versionKeyOf(document.kind, document.project, document.id)

    if (byKey.has(key)) {
      copies.push({ document, sameAs: byKey.get(key) })
    } else {
      byKey.set(key, document)
    }
  }

  return {
    documents: [...byKey.values()],
    copies,
    unsorted: read.filter(({ file, document }) => document === undefined && file.place !== 'raw').map(({ file }) => file),
  }
}

export const invalidateDocumentCache = path => {
  if (path === undefined) {
    parsedFiles.clear()
  } else {
    parsedFiles.delete(path)
  }
}

const findDocumentsWithId = (kind, id, kinds) =>
  listDocumentFiles(kinds)
    .filter(({ path }) => basename(path, '.md') === id)
    .flatMap(file => readDocumentAt(file, kinds) ?? [])
    .filter(document => document.kind === kind)
    .sort(byPlace)

export const readDocument = (kind, project, id, kinds = allKinds()) => {
  if (!isKind(kind, kinds) || !isSafeName(project) || !isSafeName(id)) {
    return undefined
  }
  const isWanted = document => document?.kind === kind && document.project === project

  for (const file of usualFilesOf(kind, project, id, kinds)) {
    const document = existsSync(file.path) ? readDocumentAt(file, kinds) : undefined

    if (isWanted(document)) {
      return document
    }
  }

  return findDocumentsWithId(kind, id, kinds).find(isWanted)
}

// A whole id names one document, so a reference to it holds from any project.
export const findReferencedDocument = (kind, project, id, kinds = allKinds()) => {
  if (!isKind(kind, kinds) || !isSafeName(project) || !isSafeName(id)) {
    return undefined
  }
  const found = findDocumentsWithId(kind, id, kinds)
  const inSameProject = found.find(document => document.project === project)

  return inSameProject ?? (new Set(found.map(document => document.project)).size === 1 ? found[0] : undefined)
}

const versionKeyOf = (kind, project, id) => [kind, project, id].join('/')

export const isActive = ({ replacedBy, isArchived }) => replacedBy === undefined && !isArchived

const isOfProject = ({ project, repositories }, name) => project === name || repositories.includes(name)

/** Splits listed documents in those of the project and those that belong to no project, each newest first. */
export const splitByProject = (documents, project) => {
  const kinds = allKinds()
  // A document that belongs to no project is kept up to date for months, so it is as new as its last change.
  const momentOf = ({ kind, id, path }) =>
    kinds[kind].filedUnder === undefined ? id : describeMoment(statSync(path).mtime).fileTimestamp
  const newestFirst = documents
    .map(document => ({ document, moment: momentOf(document) }))
    .sort((earlier, later) => later.moment.localeCompare(earlier.moment))
    .map(({ document }) => document)

  return {
    ofProject: newestFirst.filter(document => isOfProject(document, project)),
    ofEveryProject: newestFirst.filter(document => !isOfProject(document, project)),
  }
}

const findDroppedCycleEdges = documents => {
  const byKey = new Map(documents.map(doc => [versionKeyOf(doc.kind, doc.project, doc.id), doc]))
  const visited = new Set()
  const dropped = new Set()

  for (const [startKey] of byKey) {
    if (visited.has(startKey)) {
      continue
    }
    const path = []
    const pathIndex = new Map()
    let currentKey = startKey

    while (currentKey !== undefined && !visited.has(currentKey)) {
      if (pathIndex.has(currentKey)) {
        const cycle = path.slice(pathIndex.get(currentKey))
        let maxIndex = 0

        for (let i = 1; i < cycle.length; i += 1) {
          if (cycle[i].doc.id.localeCompare(cycle[maxIndex].doc.id) > 0) {
            maxIndex = i
          }
        }

        const predIndex = (maxIndex - 1 + cycle.length) % cycle.length
        dropped.add(cycle[predIndex].key)
        break
      }

      const currentDoc = byKey.get(currentKey)

      if (currentDoc === undefined) {
        break
      }
      pathIndex.set(currentKey, path.length)
      path.push({ key: currentKey, doc: currentDoc })
      currentKey =
        currentDoc.replaces === undefined
          ? undefined
          : versionKeyOf(currentDoc.kind, currentDoc.project, currentDoc.replaces)
    }

    for (const { key } of path) {
      visited.add(key)
    }
  }

  return dropped
}

export const listDocuments = ({ kind, project, store } = {}) => {
  const kinds = allKinds()
  const isForEveryProject = listedKind => kinds[listedKind].filedUnder !== undefined
  const belongsToProject = document =>
    project === undefined || isForEveryProject(document.kind) || isOfProject(document, project)
  const rawDocuments = (store ?? readStore(kinds)).documents
    .filter(document => kind === undefined || document.kind === kind)
    .map(document => ({
      ...document,
      repositories: repositoriesNamedIn(document.sections, kinds[document.kind].sections),
    }))
    .sort((earlier, later) => later.id.localeCompare(earlier.id))
  const droppedCycleEdges = findDroppedCycleEdges(rawDocuments)
  const documents =
    droppedCycleEdges.size === 0
      ? rawDocuments
      : rawDocuments.map(document =>
          droppedCycleEdges.has(versionKeyOf(document.kind, document.project, document.id))
            ? { ...document, replaces: undefined }
            : document,
        )
  const newestReplacement = new Map(
    documents
      .slice()
      .reverse()
      .flatMap(document =>
        document.replaces === undefined
          ? []
          : [[versionKeyOf(document.kind, document.project, document.replaces), document.id]],
      ),
  )

  return documents.filter(belongsToProject).map(document => ({
    ...document,
    replacedBy: newestReplacement.get(versionKeyOf(document.kind, document.project, document.id)),
  }))
}

const formatCompactStepSummary = (step, dependencies) => {
  const mark = step.isDone ? 'x' : ' '
  const title = step.rawLine.replace(CHECKLIST_ITEM_PATTERN, '').replace(TASK_NUMBER_PATTERN, '').trim()
  const deps = dependencies[step.number] ?? []
  const hasDependsOn = /\bdepends on:/i.test(title)
  const depsSuffix =
    deps.length > 0 && !hasDependsOn
      ? ` (Depends on: ${deps.map(needed => `step ${needed}`).join(', ')})`
      : ''

  return `- [${mark}] ${step.number}. ${title}${depsSuffix}`
}

const projectChecklistSectionLines = (sectionRawLines, parsedSection, stepNumber) => {
  const fences = createFenceTracker()
  const preambleLines = []
  const steps = []

  for (const rawLine of sectionRawLines) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)

    if (!isFenceLine && !isInFence && CHECKLIST_ITEM_PATTERN.test(line)) {
      steps.push({
        number: steps.length + 1,
        isDone: !UNTICKED_ITEM_PATTERN.test(line),
        rawLine: line,
        lines: [line],
      })
    } else if (steps.length === 0) {
      preambleLines.push(line)
    } else {
      steps[steps.length - 1].lines.push(line)
    }
  }

  if (stepNumber < 1 || stepNumber > steps.length) {
    return {
      error: `Step ${stepNumber} does not exist (this section has ${steps.length} step${steps.length === 1 ? '' : 's'}).`,
    }
  }

  const dependencies = stepDependenciesOf(parsedSection)
  const includedSteps = new Set([stepNumber])
  const queue = [stepNumber]

  while (queue.length > 0) {
    const current = queue.shift()

    for (const needed of dependencies[current] ?? []) {
      if (!includedSteps.has(needed) && needed >= 1 && needed <= steps.length) {
        includedSteps.add(needed)
        queue.push(needed)
      }
    }
  }

  const projectedStepLines = []

  for (const step of steps) {
    if (includedSteps.has(step.number)) {
      const trimmed = [...step.lines]

      while (trimmed.length > 1 && trimmed[trimmed.length - 1] === '') {
        trimmed.pop()
      }
      projectedStepLines.push(...trimmed)
    } else {
      projectedStepLines.push(formatCompactStepSummary(step, dependencies))
    }
  }

  const hasTrailingBlank = sectionRawLines.length > 0 && sectionRawLines[sectionRawLines.length - 1].trimEnd() === ''

  return {
    lines: [...preambleLines, ...projectedStepLines, ...(hasTrailingBlank ? [''] : [])],
  }
}

export const projectDocumentStep = (fileText, layout, document, stepNumber) => {
  const numberedNames = new Set((layout?.sections ?? []).filter(isNumberedChecklist).map(section => section.name))

  if (numberedNames.size === 0) {
    return { error: `${document.kind} has no numbered checklist steps.` }
  }

  const normalized = fileText.replace(/\r/g, '')
  const [frontMatter = ''] = FRONT_MATTER_PATTERN.exec(normalized) ?? ['']
  const body = normalized.slice(frontMatter.length)
  const lines = body.split('\n')
  const fences = createFenceTracker()
  const outputLines = []
  let currentSectionName
  let currentSectionLines = []
  let foundNumberedSection = false

  const flushSection = () => {
    if (currentSectionName === undefined) {
      return undefined
    }
    if (!numberedNames.has(currentSectionName)) {
      outputLines.push(...currentSectionLines)
      return undefined
    }

    foundNumberedSection = true
    const parsedSection = document.sections.find(section => section.name === currentSectionName) ?? {
      contentLines: [],
    }
    const projected = projectChecklistSectionLines(currentSectionLines, parsedSection, stepNumber)

    if (projected.error !== undefined) {
      return projected.error
    }
    outputLines.push(...projected.lines)

    return undefined
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)
    const sectionName = !isFenceLine && !isInFence ? SECTION_LINE_PATTERN.exec(line)?.[1].trim() : undefined

    if (sectionName !== undefined) {
      const error = flushSection()

      if (error !== undefined) {
        return { error }
      }
      currentSectionName = sectionName
      currentSectionLines = []
      outputLines.push(line)
    } else if (currentSectionName === undefined) {
      outputLines.push(line)
    } else {
      currentSectionLines.push(line)
    }
  }

  const error = flushSection()

  if (error !== undefined) {
    return { error }
  }
  if (!foundNumberedSection) {
    return { error: `${document.kind} ${document.id} has no numbered checklist section.` }
  }

  return { text: `${frontMatter}${outputLines.join('\n')}` }
}
