import { NOTHING_TO_RECORD, allKinds, listDocuments, readDocument } from './documents.mjs'

const LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/
const CODE_FENCE_PATTERN = /^(```|~~~)/
const REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g

const describeKind = ({ label, pluralLabel, tone, command, commandPurpose, titleLabel, attributesLabel, notice }) => ({
  label,
  pluralLabel,
  tone,
  command,
  commandPurpose,
  titleLabel: titleLabel ?? 'title',
  attributesLabel: attributesLabel ?? 'Fields',
  notice,
})

export const describeIndex = () => {
  const kinds = allKinds()

  return {
    kinds: Object.fromEntries(Object.entries(kinds).map(([kind, details]) => [kind, describeKind(details)])),
    documents: listDocuments()
      .filter(document => document.replacedBy === undefined)
      .map(({ kind, project, id, title, fields }) => ({
        kind,
        project,
        id,
        title,
        branch: fields.branch === 'none' ? undefined : fields.branch,
      })),
  }
}

const copyTextOf = (section, sectionLayout) =>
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

const progressOf = body => {
  let isInCodeFence = false
  const marks = body.split('\n').flatMap(line => {
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    }

    return isInCodeFence ? [] : (TASK_LINE_PATTERN.exec(line)?.slice(1, 2) ?? [])
  })

  return { done: marks.filter(mark => mark !== ' ').length, total: marks.length }
}

export const pageAddressOf = (kind, project, id) => `/doc?${new URLSearchParams({ kind, project, id })}`

const pagesOfDocumentsNamedIn = (body, project) => {
  const pages = Array.from(body.matchAll(REFERENCE_PATTERN)).flatMap(([reference, kind, id]) =>
    readDocument(kind, project, id) === undefined ? [] : [[reference, pageAddressOf(kind, project, id)]],
  )

  return pages.length === 0 ? undefined : Object.fromEntries(pages)
}

const summaryOfVersion = version => version && { id: version.id, title: version.title }

const earlierVersionsOf = (version, versionWithId) => {
  const earlier = versionWithId(version?.replaces)

  return earlier === undefined ? [] : [summaryOfVersion(earlier), ...earlierVersionsOf(earlier, versionWithId)]
}

const describeVersions = ({ kind, project, id }) => {
  const versions = listDocuments({ kind, project })
  const versionWithId = versionId => versions.find(version => version.id === versionId)
  const earlierVersions = earlierVersionsOf(versionWithId(id), versionWithId)

  return {
    earlierVersions: earlierVersions.length === 0 ? undefined : earlierVersions,
    replacedBy: summaryOfVersion(versionWithId(versionWithId(id)?.replacedBy)),
  }
}

export const describeDocument = document => {
  const { kind, project, id, path, title, fields, sections } = document
  const details = allKinds()[kind]
  const layoutOf = sectionName => details.sections?.find(sectionLayout => sectionLayout.name === sectionName)

  return {
    kind,
    project,
    id,
    path,
    title,
    fields,
    ...describeVersions(document),
    kindInfo: describeKind(details),
    copyAll: [`# ${title}`, ...sections.map(section => `## ${section.name}\n\n${section.body}`)].join('\n\n'),
    sections: sections.map(section => {
      const sectionLayout = layoutOf(section.name)
      const isUnset = section.body === NOTHING_TO_RECORD

      return {
        name: section.name,
        body: section.body,
        isUnset,
        isAttribute: sectionLayout?.isAttribute === true,
        copyText: isUnset ? undefined : copyTextOf(section, sectionLayout),
        progress: sectionLayout?.isChecklist && !isUnset ? progressOf(section.body) : undefined,
        links: pagesOfDocumentsNamedIn(section.body, project),
      }
    }),
  }
}
