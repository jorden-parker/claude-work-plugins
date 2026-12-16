export type Tone = 'amber' | 'blue' | 'violet' | 'red'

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

export type DocumentSummary = {
  kind: string
  project: string
  id: string
  title: string
  branch?: string
}

export type IndexData = {
  kinds: Record<string, KindInfo>
  documents: DocumentSummary[]
}

export type Section = {
  name: string
  body: string
  isUnset: boolean
  isAttribute: boolean
  copyText?: string
  progress?: { done: number; total: number }
}

export type DocumentData = {
  kind: string
  project: string
  id: string
  path: string
  title: string
  fields: Record<string, string>
  kindInfo: KindInfo
  copyAll: string
  sections: Section[]
}

export class RequestFailure extends Error {}

const readJson = async <Data,>(response: Response): Promise<Data> => {
  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new RequestFailure(data.error ?? `The server answered ${response.status}.`)
  }

  return data as Data
}

export const documentAddress = ({ kind, project, id }: Pick<DocumentSummary, 'kind' | 'project' | 'id'>) =>
  `/doc/${encodeURIComponent(kind)}/${encodeURIComponent(project)}/${encodeURIComponent(id)}`

export const fetchIndex = async () => readJson<IndexData>(await fetch('/api/index'))

export const fetchDocument = async (address: string) => readJson<DocumentData>(await fetch(`/api${address}`))

export const saveTick = async (document: DocumentData, sectionNumber: number, taskNumber: number, isDone: boolean) =>
  readJson<DocumentData>(
    await fetch(`/api${documentAddress(document)}/sections/${sectionNumber}/tasks/${taskNumber}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isDone }),
    }),
  )
