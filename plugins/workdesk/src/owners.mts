import { allKinds, canReplace, isActive, listDocuments, setFrontMatterField } from './documents.mjs'
import type { DocumentRecord, KindsMap, Layout } from './types.mjs'

const REFERENCE_PATTERN = /^#?([a-z][a-z0-9-]*):(.+)$/
const REFERENCES_IN_TEXT_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g

export const NO_OWNER = 'none'

export interface OwnerLookup {
  owners: DocumentRecord[]
  newestOf: (owner: DocumentRecord) => DocumentRecord
  ownerOf: (document: Pick<DocumentRecord, 'fields'>) => DocumentRecord | undefined
}

export type FindOwnerResult =
  | { owner: DocumentRecord; problem?: undefined }
  | { owner?: undefined; problem: string }

export interface NamedOwnerMatch {
  target: DocumentRecord
  owner: DocumentRecord
}

const referenceOf = ({ kind, id }: Pick<DocumentRecord, 'kind' | 'id'>): string => `${kind}:${id}`

/** An epic or a tool: a kind of document that others belong to. */
export const canOwn = (kind: string, kinds: KindsMap = allKinds()): boolean => kinds[kind]?.hasRawFolder === true

// Goals, day records and a voice profile are about the user, and an epic or a tool is an owner itself.
export const canBelong = (layout: Pick<Layout, 'hasRawFolder' | 'isPersonal'>): boolean =>
  layout.hasRawFolder !== true && layout.isPersonal !== true

const versionKeyOf = ({ kind, project }: Pick<DocumentRecord, 'kind' | 'project'>, id: string): string =>
  `${kind}/${project}/${id}`

const repositoriesOf = (document: DocumentRecord): string[] =>
  Array.isArray(document.repositories)
    ? document.repositories.filter((repository): repository is string => typeof repository === 'string')
    : []

/**
 * Finds the epic or tool each document belongs to. A document keeps the id its owner had, and a newer version
 * of the owner then takes its place, so that nothing has to be rewritten.
 */
export const createOwnerLookup = (documents: DocumentRecord[] = listDocuments()): OwnerLookup => {
  const kinds = allKinds()
  const owners = documents.filter(({ kind }) => canOwn(kind, kinds))
  const ownerByReference = new Map(owners.map(owner => [referenceOf(owner), owner]))
  const ownerByVersion = new Map(owners.map(owner => [versionKeyOf(owner, owner.id), owner]))
  const newestOf = (owner: DocumentRecord): DocumentRecord => {
    const seen = new Set<string>()
    let newest = owner

    while (newest.replacedBy !== undefined && !seen.has(newest.id) && canReplace(newest.id, newest.replacedBy)) {
      seen.add(newest.id)
      const next = ownerByVersion.get(versionKeyOf(newest, newest.replacedBy))

      if (next === undefined) {
        break
      }
      newest = next
    }

    return newest
  }
  const ownerOf = ({ fields }: Pick<DocumentRecord, 'fields'>): DocumentRecord | undefined => {
    const belongsTo = fields.belongs_to
    const owner = belongsTo === undefined ? undefined : ownerByReference.get(belongsTo)

    return owner === undefined ? undefined : newestOf(owner)
  }

  return { owners, newestOf, ownerOf }
}

/** The epic or tool that the user or Claude named, by its reference, a part of its id, or its title. */
export const findOwner = (written: string, documents: DocumentRecord[] = listDocuments()): FindOwnerResult => {
  const { owners, newestOf } = createOwnerLookup(documents)
  const trimmed = written.trim()
  const match = REFERENCE_PATTERN.exec(trimmed)
  const kind = match?.[1]
  const id = match?.[2] ?? trimmed
  const ofKind = owners.filter(owner => kind === undefined || owner.kind === kind)
  const exact = ofKind.find(owner => owner.id === id)

  if (exact !== undefined) {
    return { owner: newestOf(exact) }
  }

  const active = ofKind.filter(isActive)
  const titled = active.filter(owner => owner.title.toLowerCase() === id.toLowerCase())
  const matching = titled.length > 0 ? titled : active.filter(owner => id !== '' && owner.id.includes(id))

  if (matching.length === 1) {
    return { owner: matching[0] }
  }

  return {
    problem:
      matching.length === 0
        ? `No epic or tool is ${written}. workdesk list epic and workdesk list tool print them.`
        : `${written} is ${matching.length} epics or tools. Give the whole reference: ${matching.map(owner => `#${referenceOf(owner)}`).join(', ')}.`,
  }
}

export const describeOwner = (owner: Pick<DocumentRecord, 'kind' | 'id' | 'title'>): string =>
  `#${referenceOf(owner)}  ${owner.title}`

export const belongsToValueOf = (owner: Pick<DocumentRecord, 'kind' | 'id'> | undefined): string | undefined =>
  owner === undefined ? undefined : referenceOf(owner)

export const setOwner = (
  document: Pick<DocumentRecord, 'path'>,
  owner: Pick<DocumentRecord, 'kind' | 'id'> | undefined,
): void => {
  setFrontMatterField(document.path, 'belongs_to', belongsToValueOf(owner))
}

/** The owners of the documents that a document names, for one that has no owner itself. */
export const findOwnersOfNamed = (
  document: Pick<DocumentRecord, 'sections'>,
  documents: DocumentRecord[] = listDocuments(),
): NamedOwnerMatch[] => {
  const { ownerOf } = createOwnerLookup(documents)
  const named = document.sections.flatMap(({ body }) =>
    Array.from(body.matchAll(REFERENCES_IN_TEXT_PATTERN), ([, kind, id]) => ({ kind, id })),
  )
  const found = named.flatMap(({ kind, id }) => {
    const target = documents.find(candidate => candidate.kind === kind && candidate.id === id)
    const owner = target === undefined ? undefined : ownerOf(target)

    return target !== undefined && owner !== undefined ? [{ target, owner }] : []
  })

  return [...new Map(found.map(entry => [entry.owner.path, entry])).values()]
}

/**
 * The documents of other repositories whose epic or tool lists this one. A repository on an epic is only a hint,
 * so these are shown apart from the project's own documents and never picked for the user.
 */
export const findRelatedDocuments = (
  project: string,
  listedPaths: Set<string>,
  kind?: string,
  documents: DocumentRecord[] = listDocuments(),
): DocumentRecord[] => {
  const { ownerOf } = createOwnerLookup(documents)

  return documents.filter(document => {
    if ((kind !== undefined && document.kind !== kind) || listedPaths.has(document.path)) {
      return false
    }
    const owner = ownerOf(document)

    return owner !== undefined && repositoriesOf(owner).includes(project)
  })
}
