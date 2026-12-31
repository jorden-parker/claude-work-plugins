import { statSync } from 'node:fs'
import { basename, dirname, relative } from 'node:path'

import {
  buildLessonsForDocument,
  buildLessonsForProject,
  type BuildLessonEntry,
} from './build-lessons.mjs'
import { recordChanges } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  allKinds,
  createFenceTracker,
  documentProgress,
  findReferencedDocument,
  isActive,
  listDocuments,
  listSavedImages,
  progressOf,
  readStore,
  revisionOf,
  stepDependenciesOf,
  verifiedCommitOf,
  withoutTaskNumber,
  workdeskRootDir,
} from './documents.mjs'
import { createMisplacedCheck, listUnsorted } from './organise.mjs'
import { createOwnerLookup } from './owners.mjs'
import { findLatestRunForDoc, isValidRunId, listRunSummaries, readRunSummary, type RunSummary } from './run-ledger.mjs'
import { summarizeSpend } from './spend.mjs'
import type { DocumentRecord, FrontMatterFields, KindsMap, Layout, ParsedSection, Progress, SectionLayout } from './types.mjs'

const LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/
const TOP_LEVEL_CHECKLIST_PATTERN = /^[-*+]\s+\[([ xX])\]\s+(.*)$/
const INDENTED_CHECKLIST_PATTERN = /^\s+(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/
const INLINE_BACKTICKS_PATTERN = /(`+)[^\n]*?\1/g
const REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g
const MINUTES_IN_HOUR = 60
const HOURS_IN_WORKDAY = 8
const MAX_NON_DAY_MINUTES = MINUTES_IN_HOUR * HOURS_IN_WORKDAY
const ESTIMATE_PATTERN =
  /(?:(?:\babout\s+|\baround\s+|\btakes\s+|~\s*|\(|\bto\s+|[,–—:-]\s*)(half an|half a|an?|\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|h|days?)|\b(half an|half a)\s+(hour|day))\b(?:,?\s*(?:and\s+)?(\d+)\s*min(?:ute)?s?\b)?/gi
const TRAILING_PAREN_PATTERN = /\s*\(([^()]*)\)\s*$/
const MAX_NEXT_STEP_LENGTH = 120
const MAX_SEARCH_RESULTS = 50
const SNIPPET_LENGTH = 120

export interface KindDescription {
  label: string
  pluralLabel: string
  tone: string | undefined
  command: string | undefined
  commandPurpose: string | undefined
  titleLabel: string
  attributesLabel: string
  notice: string | undefined
}

export interface NextStepPreview {
  number: number
  text: string
}

export interface ChecklistMeta {
  nextStep?: NextStepPreview
  minutesLeft?: number
  hasUnestimatedSteps?: true
}

export interface IndexDocumentEntry extends ChecklistMeta {
  kind: string
  project: string
  id: string
  title: string
  repositories: string[] | undefined
  isArchived: boolean
  isMisplaced?: true
  branch: string | undefined
  progress: Progress | undefined
  updatedAt?: string
  linkedPlanAddress?: string
}

export interface UnsortedFileEntry {
  name: string
  folder: string
  path: string
}

export interface IndexDescription {
  kinds: Record<string, KindDescription>
  unsorted: UnsortedFileEntry[]
  documents: IndexDocumentEntry[]
}

export interface SearchDocumentsOptions {
  includeArchived?: boolean
  kind?: string
}

export interface SearchDocumentResult {
  kind: string
  project: string
  id: string
  title: string
  snippet: string
}

export interface SearchDocumentsResult {
  query: string
  results: SearchDocumentResult[]
}

export interface LinkDetail {
  href: string
  kind: string
  label: string
  tone?: string
  title: string
  progress?: Progress
}

export interface SectionLinks {
  links?: Record<string, string>
  linkDetails?: Record<string, LinkDetail>
}

export interface BacklinkEntry {
  kind: string
  label: string
  tone?: string
  project: string
  id: string
  title: string
  isPart?: true
}

export interface VersionSummary {
  id: string
  title: string
}

export interface DocumentOwnerSummary {
  kind: string
  project: string
  id: string
  title: string
  label: string
  tone: string | undefined
}

export interface DocumentSectionDescription {
  name: string
  body: string
  isUnset: boolean
  isAttribute: boolean
  emphasis: SectionLayout['emphasis']
  copyText: string | undefined
  progress: Progress | undefined
  stepDependencies?: Record<number, number[]>
  links?: Record<string, string>
  linkDetails?: Record<string, LinkDetail>
  images?: Record<string, string>
}

export interface BuildLessonSummary {
  project: string
  plan: string
  planTitle?: string
  context: string
  from: string
  to: string
  why: string
  lesson: string
  recordedAt: string
}

export interface BuildLessonsDescription {
  lessons: BuildLessonSummary[]
}

export interface RunsDescription {
  runs: RunSummary[]
}

export interface DocumentDescription {
  kind: string
  project: string
  id: string
  path: string
  title: string
  fields: FrontMatterFields
  repo?: string
  belongsTo?: DocumentOwnerSummary
  verifiedCommit?: string
  isArchived: boolean
  isMisplaced?: true
  revision: string
  changeLog: ReturnType<typeof recordChanges>
  earlierVersions: VersionSummary[] | undefined
  replacedBy: VersionSummary | undefined
  spend?: ReturnType<typeof summarizeSpend>
  buildLessons?: BuildLessonSummary[]
  latestRun?: RunSummary
  kindInfo: KindDescription
  copyAll: string
  backlinks: BacklinkEntry[] | undefined
  sections: DocumentSectionDescription[]
}

interface Subtask {
  isDone: boolean
  text: string
}

interface TopLevelStep {
  number: number
  isDone: boolean
  text: string
  subtasks: Subtask[]
}

const stringOrUndefined = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const repositoriesOf = (document: DocumentRecord): string[] =>
  Array.isArray(document.repositories)
    ? document.repositories.filter((repository): repository is string => typeof repository === 'string')
    : []

const describeKind = ({ label, pluralLabel, tone, command, commandPurpose, titleLabel, attributesLabel, notice }: Layout): KindDescription => ({
  label,
  pluralLabel,
  tone,
  command: stringOrUndefined(command),
  commandPurpose: stringOrUndefined(commandPurpose),
  titleLabel: stringOrUndefined(titleLabel) ?? 'title',
  attributesLabel: stringOrUndefined(attributesLabel) ?? 'Fields',
  notice: stringOrUndefined(notice),
})

const updatedAtOf = (path: string): string | undefined => {
  try {
    return statSync(path).mtime.toISOString()
  } catch {
    return undefined
  }
}

const amountOf = (words: string): number => (/^half/i.test(words) ? 0.5 : /^an?$/i.test(words) ? 1 : Number(words))

const minutesInUnit = (unit: string): number =>
  /^m/i.test(unit) ? 1 : /^h/i.test(unit) ? MINUTES_IN_HOUR : MINUTES_IN_HOUR * HOURS_IN_WORKDAY

export const estimateStepMinutes = (text: string): number | undefined => {
  const validEstimates: number[] = []

  for (const match of text.matchAll(ESTIMATE_PATTERN)) {
    const amountWords = match[1] ?? match[3] ?? ''
    const unit = match[2] ?? match[4] ?? ''
    const extraMinutes = Number(match[5] ?? '0')
    const minutes = amountOf(amountWords) * minutesInUnit(unit) + extraMinutes
    const isDayUnit = /^d/i.test(unit)

    if (minutes > 0 && (isDayUnit || minutes <= MAX_NON_DAY_MINUTES)) {
      validEstimates.push(minutes)
    }
  }

  return validEstimates.at(-1)
}

const cleanStepPreview = (rawText: string): string => {
  let cleaned = withoutTaskNumber(rawText).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  const trailingParen = TRAILING_PAREN_PATTERN.exec(cleaned)

  if (trailingParen !== null && estimateStepMinutes(`(${trailingParen[1]})`) !== undefined) {
    cleaned = cleaned.slice(0, trailingParen.index).trim()
  }

  return cleaned.length <= MAX_NEXT_STEP_LENGTH ? cleaned : `${cleaned.slice(0, MAX_NEXT_STEP_LENGTH - 1).trimEnd()}…`
}

const topLevelStepsOf = (section: Pick<ParsedSection, 'body'>): TopLevelStep[] => {
  const steps: TopLevelStep[] = []
  const fences = createFenceTracker()

  for (const rawLine of section.body.split('\n')) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)

    if (isFenceLine || isInFence) {
      continue
    }

    const topMatch = TOP_LEVEL_CHECKLIST_PATTERN.exec(line)

    if (topMatch !== null) {
      steps.push({ number: steps.length + 1, isDone: topMatch[1] !== ' ', text: topMatch[2].trim(), subtasks: [] })
      continue
    }

    const subMatch = INDENTED_CHECKLIST_PATTERN.exec(line)
    const currentStep = steps.at(-1)

    if (subMatch !== null && currentStep !== undefined) {
      currentStep.subtasks.push({ isDone: subMatch[1] !== ' ', text: subMatch[2].trim() })
    }
  }

  return steps
}

const isStepComplete = (step: TopLevelStep): boolean =>
  step.isDone && step.subtasks.every(subtask => subtask.isDone)

const describeChecklistMeta = (document: DocumentRecord, kinds: KindsMap): ChecklistMeta => {
  const checklistNames = new Set(
    (kinds[document.kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const checklistSections = document.sections.filter(
    section => checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD,
  )

  if (checklistSections.length === 0) {
    return {}
  }

  let nextStep: NextStepPreview | undefined
  const remainingItems: Array<TopLevelStep | Subtask> = []

  for (const section of checklistSections) {
    const steps = topLevelStepsOf(section)
    const dependencies = stepDependenciesOf(section)

    if (nextStep === undefined) {
      const candidate = steps.find(
        step =>
          !isStepComplete(step) &&
          (dependencies[step.number] ?? []).every(needed => {
            const dependency = steps[needed - 1]
            return dependency !== undefined && isStepComplete(dependency)
          }),
      )

      if (candidate !== undefined) {
        const previewText = candidate.isDone
          ? candidate.subtasks.find(subtask => !subtask.isDone)?.text ?? candidate.text
          : candidate.text

        nextStep = { number: candidate.number, text: cleanStepPreview(previewText) }
      }
    }

    for (const step of steps) {
      if (!step.isDone) {
        const stepEstimate = estimateStepMinutes(step.text)
        const openSubtasks = step.subtasks.filter(subtask => !subtask.isDone)

        if (stepEstimate === undefined && openSubtasks.length > 0) {
          remainingItems.push(...openSubtasks)
        } else {
          remainingItems.push(step)
        }
      } else {
        remainingItems.push(...step.subtasks.filter(subtask => !subtask.isDone))
      }
    }
  }

  const estimates = remainingItems.map(item => estimateStepMinutes(item.text))
  const known = estimates.filter((minutes): minutes is number => minutes !== undefined)
  const totalMinutes = known.length === 0 ? 0 : Math.round(known.reduce((sum, minutes) => sum + minutes, 0))
  const minutesLeft = totalMinutes > 0 ? totalMinutes : undefined
  const hasUnestimatedSteps = minutesLeft !== undefined && known.length < remainingItems.length ? true : undefined

  return {
    ...(nextStep === undefined ? {} : { nextStep }),
    ...(minutesLeft === undefined ? {} : { minutesLeft }),
    ...(hasUnestimatedSteps === undefined ? {} : { hasUnestimatedSteps }),
  }
}

const isUnfinished = (progress: Progress | undefined): boolean =>
  progress !== undefined && progress.done < progress.total

const findLinkedPlanAddress = (
  document: DocumentRecord,
  kinds: KindsMap,
  resolveRef: (refKind: string, fromProject: string, refId: string) => DocumentRecord | undefined,
  activeUnfinishedPlans: Set<string>,
): string | undefined => {
  const checklistNames = new Set(
    (kinds[document.kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const orderedSections = [
    ...document.sections.filter(section => checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD),
    ...document.sections.filter(section => !checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD),
  ]

  for (const section of orderedSections) {
    for (const [, refKind, refId] of stripCodeAndBackticks(section.body).matchAll(REFERENCE_PATTERN)) {
      if (refKind !== 'plan') {
        continue
      }
      const target = resolveRef('plan', document.project, refId)
      const targetKey = target === undefined ? undefined : `${target.kind}/${target.project}/${target.id}`

      if (targetKey !== undefined && activeUnfinishedPlans.has(targetKey)) {
        return targetKey
      }
    }
  }

  return undefined
}

export const describeIndex = (): IndexDescription => {
  const kinds = allKinds()
  const store = readStore(kinds)
  const everyDocument = listDocuments({ store })
  const activeDocuments = everyDocument.filter(document => document.replacedBy === undefined)
  const { isMisplaced } = createMisplacedCheck(everyDocument, kinds)
  const resolveRef = buildReferenceLookup(activeDocuments)
  const progressByDoc = new Map(activeDocuments.map(document => [document, documentProgress(document, kinds)]))
  const activeUnfinishedPlans = new Set(
    activeDocuments
      .filter(document => document.kind === 'plan' && !document.isArchived && isUnfinished(progressByDoc.get(document)))
      .map(document => `${document.kind}/${document.project}/${document.id}`),
  )

  return {
    kinds: Object.fromEntries(Object.entries(kinds).map(([kind, details]) => [kind, describeKind(details)])),
    unsorted: listUnsorted(store).map(({ path }) => ({
      name: basename(path, '.md'),
      folder: relative(workdeskRootDir(), dirname(path)),
      path,
    })),
    documents: activeDocuments.map(document => {
      const updatedAt = updatedAtOf(document.path)
      const progress = progressByDoc.get(document)
      const repositories = repositoriesOf(document)
      const linkedPlanAddress =
        document.kind === 'handoff' && !document.isArchived && isUnfinished(progress)
          ? findLinkedPlanAddress(document, kinds, resolveRef, activeUnfinishedPlans)
          : undefined

      return {
        kind: document.kind,
        project: document.project,
        id: document.id,
        title: document.title,
        repositories: repositories.length === 0 ? undefined : repositories,
        isArchived: document.isArchived,
        ...(isMisplaced(document) ? { isMisplaced: true as const } : {}),
        branch: document.fields.branch === 'none' ? undefined : document.fields.branch,
        progress,
        ...(updatedAt === undefined ? {} : { updatedAt }),
        ...(linkedPlanAddress === undefined ? {} : { linkedPlanAddress }),
        ...describeChecklistMeta(document, kinds),
      }
    }),
  }
}

const buildSnippet = (rawText: string, needle: string): string | undefined => {
  const collapsed = rawText.replace(/\s+/g, ' ').trim()
  const matchIndex = collapsed.toLowerCase().indexOf(needle)

  if (matchIndex === -1) {
    return undefined
  }
  if (collapsed.length <= SNIPPET_LENGTH) {
    return collapsed
  }

  const half = Math.floor((SNIPPET_LENGTH - needle.length) / 2)
  let start = Math.max(0, matchIndex - Math.max(20, half))
  let end = Math.min(collapsed.length, start + SNIPPET_LENGTH)

  if (end - start < SNIPPET_LENGTH) {
    start = Math.max(0, end - SNIPPET_LENGTH)
  }

  const prefix = start > 0 ? '…' : ''
  const suffix = end < collapsed.length ? '…' : ''

  return `${prefix}${collapsed.slice(start, end).trim()}${suffix}`
}

export const searchDocuments = (
  query: string,
  { includeArchived = false, kind }: SearchDocumentsOptions = {},
): SearchDocumentsResult => {
  const trimmed = typeof query === 'string' ? query.trim() : ''

  if (trimmed === '') {
    return { query: '', results: [] }
  }

  const needle = trimmed.toLowerCase()
  const results: SearchDocumentResult[] = []

  for (const document of listDocuments({ kind })) {
    if (document.replacedBy !== undefined || (!includeArchived && document.isArchived)) {
      continue
    }

    let snippet: string | undefined

    for (const section of document.sections) {
      snippet = buildSnippet(section.body, needle)
      if (snippet !== undefined) {
        break
      }
    }

    if (snippet === undefined) {
      const repositories = repositoriesOf(document)
      const fallbacks = [
        document.title,
        document.title.replace(/`([^`]+)`/g, '$1'),
        document.fields.branch === 'none' ? undefined : document.fields.branch,
        document.project,
        repositories.length === 0 ? undefined : repositories.join(', '),
      ].filter((candidate): candidate is string => typeof candidate === 'string' && candidate !== '')

      for (const candidate of fallbacks) {
        snippet = buildSnippet(candidate, needle)
        if (snippet !== undefined) {
          break
        }
      }
    }

    if (snippet !== undefined) {
      results.push({
        kind: document.kind,
        project: document.project,
        id: document.id,
        title: document.title,
        snippet,
      })
      if (results.length >= MAX_SEARCH_RESULTS) {
        break
      }
    }
  }

  return { query: trimmed, results }
}

const copyTextOf = (section: ParsedSection, sectionLayout: SectionLayout | undefined): string =>
  sectionLayout?.isPlainList
    ? section.body
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(line => {
          const itemText = LIST_ITEM_PATTERN.exec(line)?.[1] ?? line.trim()

          return TASK_PATTERN.exec(itemText)?.[2] ?? itemText
        })
        .join('\n')
    : section.body

export const pageAddressOf = (kind: string, project: string, id: string): string =>
  `/doc?${new URLSearchParams({ kind, project, id })}`

const stripCodeAndBackticks = (body: string): string => {
  const fences = createFenceTracker()

  return body
    .split('\n')
    .filter(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      return !isFenceLine && !isInFence
    })
    .map(line => line.replace(INLINE_BACKTICKS_PATTERN, ' '))
    .join('\n')
}

const describeSectionLinks = (body: string, project: string, kinds: KindsMap): SectionLinks => {
  const matched = Array.from(body.matchAll(REFERENCE_PATTERN)).flatMap(([reference, targetKind, targetId]) => {
    const targetDoc = findReferencedDocument(targetKind, project, targetId, kinds)

    return targetDoc === undefined ? [] : ([[reference, targetDoc]] as const)
  })

  if (matched.length === 0) {
    return {}
  }

  return {
    links: Object.fromEntries(
      matched.map(([reference, targetDoc]) => [reference, pageAddressOf(targetDoc.kind, targetDoc.project, targetDoc.id)]),
    ),
    linkDetails: Object.fromEntries(
      matched.map(([reference, targetDoc]) => {
        const targetDetails = kinds[targetDoc.kind]
        const progress = documentProgress(targetDoc, kinds)

        return [
          reference,
          {
            href: pageAddressOf(targetDoc.kind, targetDoc.project, targetDoc.id),
            kind: targetDoc.kind,
            label: targetDetails.label,
            ...(targetDetails.tone === undefined ? {} : { tone: targetDetails.tone }),
            title: targetDoc.title,
            ...(progress === undefined ? {} : { progress }),
          },
        ]
      }),
    ),
  }
}

const describeSectionImages = (document: DocumentRecord, body: string): { images?: Record<string, string> } => {
  const images = listSavedImages(document, body)

  return images.length === 0
    ? {}
    : {
        images: Object.fromEntries(
          images.map(({ target, name }) => [
            target,
            `/api/doc/${[document.kind, document.project, document.id, 'images', name].map(encodeURIComponent).join('/')}`,
          ]),
        ),
      }
}

const describeStepDependencies = (section: ParsedSection): { stepDependencies?: Record<number, number[]> } => {
  const stepDependencies = stepDependenciesOf(section)

  return Object.keys(stepDependencies).length === 0 ? {} : { stepDependencies }
}

const buildReferenceLookup = (
  documents: DocumentRecord[],
): ((refKind: string, fromProject: string, refId: string) => DocumentRecord | undefined) => {
  const byFullKey = new Map<string, DocumentRecord>()
  const byKindId = new Map<string, DocumentRecord[]>()

  for (const doc of documents) {
    byFullKey.set(`${doc.kind}/${doc.project}/${doc.id}`, doc)
    const kindIdKey = `${doc.kind}/${doc.id}`
    const existing = byKindId.get(kindIdKey)

    if (existing === undefined) {
      byKindId.set(kindIdKey, [doc])
    } else {
      existing.push(doc)
    }
  }

  return (refKind, fromProject, refId) => {
    const inSameProject = byFullKey.get(`${refKind}/${fromProject}/${refId}`)

    if (inSameProject !== undefined) {
      return inSameProject
    }

    const elsewhere = byKindId.get(`${refKind}/${refId}`)

    return elsewhere?.length === 1 ? elsewhere[0] : undefined
  }
}

const findBacklinks = (
  { kind, id, path }: Pick<DocumentRecord, 'kind' | 'id' | 'path'>,
  kinds: KindsMap,
  allDocs = listDocuments(),
): BacklinkEntry[] | undefined => {
  const resolveRef = buildReferenceLookup(allDocs)
  const { ownerOf } = createOwnerLookup(allDocs)
  const backlinks: BacklinkEntry[] = allDocs
    .filter(other => isActive(other) && other.path !== path)
    .filter(other =>
      ownerOf(other)?.path === path ||
      other.sections.some(section =>
        Array.from(stripCodeAndBackticks(section.body).matchAll(REFERENCE_PATTERN)).some(
          ([, refKind, refId]) =>
            refKind === kind &&
            refId === id &&
            resolveRef(refKind, other.project, refId)?.path === path,
        ),
      ),
    )
    .map(other => {
      const otherDetails = kinds[other.kind]

      return {
        kind: other.kind,
        label: otherDetails.label,
        ...(otherDetails.tone === undefined ? {} : { tone: otherDetails.tone }),
        project: other.project,
        id: other.id,
        title: other.title,
        ...(ownerOf(other)?.path === path ? { isPart: true as const } : {}),
      }
    })

  return backlinks.length === 0 ? undefined : backlinks
}

const summaryOfVersion = (version: DocumentRecord | undefined): VersionSummary | undefined =>
  version === undefined ? undefined : { id: version.id, title: version.title }

const earlierVersionsOf = (
  version: DocumentRecord | undefined,
  versionWithId: (id: string | undefined) => DocumentRecord | undefined,
  visited = new Set<string>(),
): VersionSummary[] => {
  if (version === undefined || visited.has(version.id)) {
    return []
  }
  visited.add(version.id)
  const earlier = versionWithId(version.replaces)

  if (earlier === undefined || visited.has(earlier.id)) {
    return []
  }

  return [{ id: earlier.id, title: earlier.title }, ...earlierVersionsOf(earlier, versionWithId, visited)]
}

const describeVersions = ({
  kind,
  project,
  id,
}: Pick<DocumentRecord, 'kind' | 'project' | 'id'>): {
  earlierVersions: VersionSummary[] | undefined
  replacedBy: VersionSummary | undefined
} => {
  const versions = listDocuments({ kind, project }).filter(version => version.project === project)
  const versionWithId = (versionId: string | undefined): DocumentRecord | undefined =>
    versionId === undefined ? undefined : versions.find(version => version.id === versionId)
  const earlierVersions = earlierVersionsOf(versionWithId(id), versionWithId)

  return {
    earlierVersions: earlierVersions.length === 0 ? undefined : earlierVersions,
    replacedBy: summaryOfVersion(versionWithId(versionWithId(id)?.replacedBy)),
  }
}

const planTitleMapOf = (plans: DocumentRecord[]): Map<string, string> =>
  new Map(plans.map(plan => [`${plan.project}/${plan.id}`, plan.title]))

const summarizeBuildLesson = (
  entry: BuildLessonEntry,
  planTitles: Map<string, string>,
): BuildLessonSummary => {
  const planTitle = planTitles.get(`${entry.project}/${entry.plan}`)

  return {
    project: entry.project,
    plan: entry.plan,
    ...(planTitle === undefined ? {} : { planTitle }),
    context: entry.context,
    from: entry.from,
    to: entry.to,
    why: entry.why,
    lesson: entry.lesson,
    recordedAt: entry.recorded_at,
  }
}

export const describeBuildLessons = (project?: string): BuildLessonsDescription => {
  const planTitles = planTitleMapOf(listDocuments({ kind: 'plan' }))
  const lessons = buildLessonsForProject(project).map(entry => summarizeBuildLesson(entry, planTitles))

  return { lessons }
}

export { isValidRunId }

export const describeRuns = (
  docId?: string,
  env: NodeJS.ProcessEnv = process.env,
): RunsDescription => {
  const trimmed = typeof docId === 'string' ? docId.trim() : ''
  const allRuns = listRunSummaries(env)
  if (trimmed === '') {
    return { runs: allRuns }
  }
  if (!isValidRunId(trimmed)) {
    return { runs: [] }
  }
  return {
    runs: allRuns.filter(
      run =>
        run.docId === trimmed ||
        (run.docId === null && run.planPath !== null && basename(run.planPath, '.md') === trimmed),
    ),
  }
}

export const describeRun = (
  runId: string,
  env: NodeJS.ProcessEnv = process.env,
): RunSummary | undefined => readRunSummary(runId, env)

export const describeDocument = (document: DocumentRecord): DocumentDescription => {
  const { kind, project, id, path, title, fields, isArchived, sections } = document
  const kinds = allKinds()
  const details = kinds[kind]
  const layoutOf = (sectionName: string): SectionLayout | undefined =>
    details.sections?.find(sectionLayout => sectionLayout.name === sectionName)
  const spend = summarizeSpend({ documentId: id })
  const verifiedCommit = verifiedCommitOf(document)
  const everyDocument = listDocuments()
  const owner = createOwnerLookup(everyDocument).ownerOf(document)
  const listed = everyDocument.find(other => other.path === path)
  const allPlans = kind === 'plan' ? everyDocument.filter(other => other.kind === 'plan') : []
  const rawBuildLessons = kind === 'plan' ? buildLessonsForDocument(document, allPlans) : []
  const buildLessons =
    rawBuildLessons.length === 0
      ? []
      : (() => {
          const planTitles = planTitleMapOf(allPlans)
          return rawBuildLessons.map(entry => summarizeBuildLesson(entry, planTitles))
        })()
  const latestRun = kind === 'plan' ? findLatestRunForDoc(id) : undefined

  return {
    kind,
    project,
    id,
    path,
    title,
    fields,
    ...(fields.repo === undefined ? {} : { repo: fields.repo }),
    ...(owner === undefined
      ? {}
      : {
          belongsTo: {
            kind: owner.kind,
            project: owner.project,
            id: owner.id,
            title: owner.title,
            label: kinds[owner.kind].label,
            tone: kinds[owner.kind].tone,
          },
        }),
    ...(verifiedCommit === undefined ? {} : { verifiedCommit }),
    isArchived,
    ...(listed !== undefined && createMisplacedCheck(everyDocument, kinds).isMisplaced(listed)
      ? { isMisplaced: true as const }
      : {}),
    revision: revisionOf(path),
    changeLog: recordChanges(document),
    ...describeVersions(document),
    ...(spend.sessions > 0 && spend.totalUsd > 0 ? { spend } : {}),
    ...(buildLessons.length > 0 ? { buildLessons } : {}),
    ...(latestRun === undefined ? {} : { latestRun }),
    kindInfo: describeKind(details),
    copyAll: [`# ${title}`, ...sections.map(section => `## ${section.name}\n\n${section.body}`)].join('\n\n'),
    backlinks: findBacklinks(document, kinds),
    sections: sections.map(section => {
      const sectionLayout = layoutOf(section.name)
      const isUnset = section.body === NOTHING_TO_RECORD

      return {
        name: section.name,
        body: section.body,
        isUnset,
        isAttribute: sectionLayout?.isAttribute === true,
        emphasis: sectionLayout?.emphasis,
        copyText: isUnset ? undefined : copyTextOf(section, sectionLayout),
        progress: sectionLayout?.isChecklist && !isUnset ? progressOf(section.body) : undefined,
        ...(sectionLayout?.isChecklist ? describeStepDependencies(section) : {}),
        ...describeSectionLinks(section.body, project, kinds),
        ...describeSectionImages(document, section.body),
      }
    }),
  }
}
