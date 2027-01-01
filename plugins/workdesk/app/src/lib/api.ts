import useSWR, { mutate } from 'swr'

import type { DocumentIdentity } from '@/lib/addresses'

export type Tone = 'amber' | 'blue' | 'violet' | 'red'

export type Progress = { done: number; total: number }

export type Emphasis = 'lead' | 'attention' | 'reference'

export type LinkDetail = {
  href: string
  kind: string
  label: string
  tone?: string
  title: string
  progress?: Progress
}

export type BacklinkSummary = {
  kind: string
  label: string
  tone?: string
  project: string
  id: string
  title: string
  /** Whether the document belongs to this one, which is then an epic or a tool. */
  isPart?: boolean
}

export type KindInfo = {
  label: string
  pluralLabel: string
  tone?: string
  command?: string
  commandPurpose?: string
  titleLabel: string
  attributesLabel: string
  notice?: string
}

export type NextStepSummary = { number: number; text: string }

export type ModelSpendEntry = {
  usd: number
  turns?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export type ModelSpend = ModelSpendEntry

export type SpendSummary = {
  days?: number
  isEstimate?: boolean
  totalUsd: number
  cacheHitRate: number
  sessions?: number
  byModel: Record<string, ModelSpendEntry | number>
  unpricedTokens?: number
  unpricedModels?: string[]
  unattributedUsd?: number
}

export type WeeklySpend = SpendSummary & {
  days: number
  sessions: number
  projects?: string[]
  unknownProjectUsd?: number
  from?: string
  to?: string
  calendarWeekUsd?: number
  calendarWeekFrom?: string
}

export type SearchResult = {
  kind: string
  project: string
  id: string
  title: string
  snippet: string
}

export type SearchResponse = {
  query: string
  results: SearchResult[]
}

export type ParkResponse = {
  kind: 'parking-lot'
  project: 'Workdesk'
  id: 'parking-lot'
  path: string
  item: string
}

export type DocumentSummary = {
  kind: string
  project: string
  id: string
  title: string
  repositories?: string[]
  branch?: string
  isArchived?: boolean
  progress?: Progress
  updatedAt?: string
  nextStep?: NextStepSummary
  minutesLeft?: number
  hasUnestimatedSteps?: boolean
  linkedPlanAddress?: string
  /** Whether its file is in a folder where it does not belong. */
  isMisplaced?: boolean
}

/** A file in the Workdesk folder that does not say what it is. */
export type UnsortedFile = { name: string; folder: string; path: string }

export type IndexData = {
  kinds: Record<string, KindInfo>
  documents: DocumentSummary[]
  unsorted?: UnsortedFile[]
}

export type Section = {
  name: string
  body: string
  isUnset: boolean
  isAttribute: boolean
  emphasis?: Emphasis
  copyText?: string
  progress?: Progress
  stepDependencies?: Record<string, number[]>
  links?: Record<string, string>
  linkDetails?: Record<string, LinkDetail>
  images?: Record<string, string>
}

export type VersionSummary = { id: string; title: string }

export type ChangeLogEntry = { at: string; changes: string[] }

export type BuildLessonSummary = {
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

export type BuildLessonsResponse = {
  lessons: BuildLessonSummary[]
}

export type PauseChoiceSummary = {
  key: string
  label: string
}

export type RunPauseReason =
  | string
  | {
      code?: string
      message: string
      choices?: PauseChoiceSummary[]
    }

export type AgentCostSummary = {
  usd: number
  turns: number
  cacheHitRate?: number
  model?: string
}

export type RunTelemetrySummary = {
  cacheHitRate: number | null
  totalTurns: number
  byAgent: Record<string, AgentCostSummary>
  errorSignatures?: Record<string, number>
  loopCapHits?: Record<string, number>
}

export type RunActivityEvent = {
  seq: number
  ts: string
  node: string
  kind: 'node_start' | 'tool' | 'text' | 'check' | 'pause' | 'node_end' | 'error'
  tool?: string
  summary: string
  turn?: number
  usd?: number
  model?: string
}

export type RunSummary = {
  runId: string
  graphName: string
  title?: string | null
  startedAt?: string | null
  docId: string | null
  planPath: string | null
  status: string
  currentNode: string | null
  supersteps: number
  totalUsd: number
  maxRunUsd: number | null
  updatedAt: string
  pauseReason: RunPauseReason | null
  telemetry: RunTelemetrySummary
  loopCounts: Record<string, number>
  events?: RunActivityEvent[]
}

export type RunsResponse = {
  runs: RunSummary[]
}

export type DocumentData = {
  kind: string
  project: string
  id: string
  path: string
  title: string
  revision?: string
  repo?: string
  verifiedCommit?: string
  fields: Record<string, string>
  isArchived?: boolean
  isMisplaced?: boolean
  changeLog?: ChangeLogEntry[]
  buildLessons?: BuildLessonSummary[]
  latestRun?: RunSummary
  earlierVersions?: VersionSummary[]
  replacedBy?: VersionSummary
  backlinks?: BacklinkSummary[]
  belongsTo?: BacklinkSummary
  spend?: SpendSummary
  kindInfo: KindInfo
  copyAll: string
  sections: Section[]
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export class RequestFailure extends ApiError {}

export const isConflictError = (thrown: unknown) => thrown instanceof ApiError && thrown.status === 409

export const reasonOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown))

const readJson = async <Data,>(response: Response): Promise<Data> => {
  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new RequestFailure(data.error ?? `The server answered ${response.status}.`, response.status)
  }

  return data as Data
}

const documentDataAddress = ({ kind, project, id }: DocumentIdentity) =>
  `/api/doc/${encodeURIComponent(kind)}/${encodeURIComponent(project)}/${encodeURIComponent(id)}`

const fetchJson = async <Data,>(address: string) => readJson<Data>(await fetch(address))

const INDEX_DATA_ADDRESS = '/api/index'

const fetchAhead = (address: string) => mutate(address, fetchJson(address), { revalidate: false }).catch(() => undefined)

export const useIndex = () => useSWR<IndexData, RequestFailure>(INDEX_DATA_ADDRESS, fetchJson)

export const fetchIndexAhead = () => fetchAhead(INDEX_DATA_ADDRESS)

export const useDocument = (identity?: DocumentIdentity) =>
  useSWR<DocumentData, RequestFailure>(identity === undefined ? null : documentDataAddress(identity), fetchJson)

export const fetchDocumentAhead = (identity: DocumentIdentity) => fetchAhead(documentDataAddress(identity))

export const reloadDocument = (document: DocumentIdentity) => mutate(documentDataAddress(document))

const saveChange = async (document: DocumentIdentity, part: string, change: Record<string, unknown>) => {
  const saved = await readJson<DocumentData>(
    await fetch(`${documentDataAddress(document)}/${part}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    }),
  )

  await mutate(documentDataAddress(saved), saved, { revalidate: false })

  return saved
}

export const saveTick = (document: DocumentData, sectionNumber: number, taskNumber: number, isDone: boolean) =>
  saveChange(
    document,
    `sections/${sectionNumber}/tasks/${taskNumber}`,
    document.revision === undefined ? { isDone } : { isDone, revision: document.revision },
  )

export const saveAllArchived = async (documents: DocumentSummary[], isArchived: boolean) => {
  const outcomes = await Promise.allSettled(documents.map(document => saveChange(document, 'archived', { isArchived })))

  await fetchIndexAhead()

  return outcomes.flatMap((outcome, position) =>
    outcome.status === 'rejected' ? [{ document: documents[position], reason: reasonOf(outcome.reason) }] : [],
  )
}

export const saveArchived = async (document: DocumentData, isArchived: boolean) => {
  const saved = await saveChange(document, 'archived', { isArchived })

  fetchIndexAhead()

  return saved
}

export const searchDocuments = async (query: string, includeArchived = false, signal?: AbortSignal) => {
  const params = new URLSearchParams({ q: query, archived: includeArchived ? 'true' : 'false' })

  return readJson<SearchResponse>(await fetch(`/api/search?${params}`, { signal }))
}

export const parkThought = async (text: string, project?: string) => {
  const saved = await readJson<ParkResponse>(
    await fetch('/api/park', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(project === undefined ? { text } : { text, project }),
    }),
  )

  await fetchIndexAhead()

  return saved
}

const fetchSpend = async (address: string): Promise<WeeklySpend | undefined> => {
  try {
    const data = await fetchJson<Partial<WeeklySpend>>(address)

    return typeof data?.totalUsd === 'number' && typeof data?.days === 'number' ? (data as WeeklySpend) : undefined
  } catch {
    return undefined
  }
}

export const useSpend = (days = 7, project?: string) => {
  const params = new URLSearchParams({ days: String(days) })
  if (project !== undefined) {
    params.set('project', project)
  }

  return useSWR<WeeklySpend | undefined>(`/api/spend?${params}`, fetchSpend, {
    shouldRetryOnError: false,
    revalidateOnFocus: true,
    refreshInterval: 60_000,
    keepPreviousData: false,
  })
}

const fetchBuildLessons = async (address: string): Promise<BuildLessonsResponse | undefined> => {
  try {
    const data = await fetchJson<Partial<BuildLessonsResponse>>(address)

    return Array.isArray(data?.lessons) ? { lessons: data.lessons } : undefined
  } catch {
    return undefined
  }
}

export const useBuildLessons = (project?: string) => {
  const params = new URLSearchParams()
  if (project !== undefined) {
    params.set('project', project)
  }
  const query = params.toString()

  return useSWR<BuildLessonsResponse | undefined>(
    query === '' ? '/api/build-lessons' : `/api/build-lessons?${query}`,
    fetchBuildLessons,
    {
      shouldRetryOnError: false,
      revalidateOnFocus: true,
      keepPreviousData: false,
    },
  )
}

const isRunActive = (run?: Pick<RunSummary, 'status'>): boolean =>
  run?.status.toLowerCase() === 'running'

const isRunPaused = (run?: Pick<RunSummary, 'status'>): boolean =>
  run?.status.toLowerCase() === 'paused'

const runsRefreshInterval = (runs?: RunSummary[]): number => {
  if (runs === undefined || runs.some(isRunActive)) return 1_000
  if (runs.some(isRunPaused)) return 2_000
  return 3_000
}

const runRefreshInterval = (run?: RunSummary): number => {
  if (run === undefined || isRunActive(run)) return 1_000
  if (isRunPaused(run)) return 2_000
  return 4_000
}

const docRunRefreshInterval = (latest?: RunSummary): number => {
  if (latest === undefined || isRunActive(latest)) return 1_500
  if (isRunPaused(latest)) return 3_000
  return 5_000
}

const fetchRuns = async (address: string): Promise<RunSummary[] | undefined> => {
  try {
    const data = await fetchJson<Partial<RunsResponse>>(address)

    return Array.isArray(data?.runs) ? data.runs : undefined
  } catch {
    return undefined
  }
}

export const useRuns = (enabled = true) =>
  useSWR<RunSummary[] | undefined>(enabled ? '/api/runs' : null, fetchRuns, {
    shouldRetryOnError: false,
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    dedupingInterval: 400,
    focusThrottleInterval: 500,
    refreshInterval: runsRefreshInterval,
    keepPreviousData: false,
  })

const fetchRun = async (address: string): Promise<RunSummary | undefined> => {
  try {
    const data = await fetchJson<Partial<RunSummary>>(address)

    return typeof data?.runId === 'string' ? (data as RunSummary) : undefined
  } catch {
    return undefined
  }
}

export const useRun = (runId?: string) =>
  useSWR<RunSummary | undefined>(
    runId === undefined || runId === '' ? null : `/api/runs/${encodeURIComponent(runId)}`,
    fetchRun,
    {
      shouldRetryOnError: false,
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      dedupingInterval: 0,
      focusThrottleInterval: 500,
      refreshInterval: runRefreshInterval,
      keepPreviousData: false,
    },
  )

const fetchDocLatestRun = async (address: string): Promise<RunSummary | undefined> => {
  try {
    const data = await fetchJson<Partial<RunsResponse>>(address)
    if (!Array.isArray(data?.runs) || data.runs.length === 0) {
      return undefined
    }
    return data.runs[0]
  } catch {
    return undefined
  }
}

export const useDocRun = (docId?: string) =>
  useSWR<RunSummary | undefined>(
    docId === undefined || docId === '' ? null : `/api/runs?${new URLSearchParams({ docId })}`,
    fetchDocLatestRun,
    {
      shouldRetryOnError: false,
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      dedupingInterval: 400,
      focusThrottleInterval: 500,
      refreshInterval: docRunRefreshInterval,
      keepPreviousData: false,
    },
  )
