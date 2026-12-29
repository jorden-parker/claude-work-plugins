export interface SectionLayout {
  name: string
  guidance?: string
  placeholder?: string
  emphasis?: 'lead' | 'attention' | 'reference' | string
  isChecklist?: boolean
  isNumbered?: boolean
  isReadyToBuild?: boolean
  isRepositoryList?: boolean
  isRawSource?: boolean
  isKeptAsWritten?: boolean
  holdsNames?: boolean
  allowedValues?: string[]
  isWholeNumber?: boolean
  isDatePair?: boolean
  [key: string]: unknown
}

export interface Layout {
  kind: string
  label: string
  pluralLabel: string
  tone?: string
  titleGuidance?: string
  isTitleCased?: boolean
  hasRawFolder?: boolean
  filedUnder?: string
  isPersonal?: boolean
  sections: SectionLayout[]
  [key: string]: unknown
}

export type KindsMap = Record<string, Layout>

export interface ParsedSection {
  name: string
  contentLines: string[]
  body: string
  [key: string]: unknown
}

export interface ParsedDocument {
  title: string
  sections: ParsedSection[]
  [key: string]: unknown
}

export type FrontMatterFields = Record<string, string | undefined>

export interface SplitFrontMatterResult {
  fields: FrontMatterFields
  body: string
}

export interface Progress {
  done: number
  total: number
}

export interface TaskItem {
  isDone: boolean
  text: string
  indent?: string
  number?: number
  lineIndex?: number
  [key: string]: unknown
}

export type DocumentPlace = 'home' | 'legacy' | 'stray' | 'raw'

export interface DocumentLocation {
  place: DocumentPlace
  folderKind?: string
  folderProject?: string
  homeDir?: string
  isHistory?: boolean
}

export interface DocumentRecord {
  kind: string
  project: string
  id: string
  path: string
  title: string
  location?: DocumentLocation
  created?: string
  modified?: string
  branch?: string
  commit?: string
  folder?: string
  mainFolder?: string
  repo?: string
  replaces?: string
  replacedBy?: string
  isArchived: boolean
  belongsTo?: string
  verifiedRevision?: string
  verifiedCommit?: string
  repositories?: string[]
  fields: FrontMatterFields
  body: string
  bodyRevision?: string
  sections: ParsedSection[]
  progress?: Progress
  [key: string]: unknown
}

export interface OwnerRef {
  kind: string
  id: string
  title?: string
  [key: string]: unknown
}

export interface ChangeEntry {
  at: string
  summary: string
  [key: string]: unknown
}

export interface FenceStepResult {
  isFenceLine: boolean
  isInFence: boolean
}

export interface FenceTracker {
  step: (line: string) => FenceStepResult
  isOpen: () => boolean
}
