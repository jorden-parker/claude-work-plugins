import { recordChanges } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  allKinds,
  documentProgress,
  findReferencedDocument,
  isActive,
  listDocuments,
  listSavedImages,
  progressOf,
  stepDependenciesOf,
} from './documents.mjs'

const LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/
const CODE_FENCE_PATTERN = /^(```|~~~)/
const INLINE_BACKTICKS_PATTERN = /(`+)[^\n]*?\1/g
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
      .map(document => ({
        kind: document.kind,
        project: document.project,
        id: document.id,
        title: document.title,
        repositories: document.repositories.length === 0 ? undefined : document.repositories,
        isArchived: document.isArchived,
        branch: document.fields.branch === 'none' ? undefined : document.fields.branch,
        progress: documentProgress(document, kinds),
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

export const pageAddressOf = (kind, project, id) => `/doc?${new URLSearchParams({ kind, project, id })}`

const stripCodeAndBackticks = body => {
  let isInCodeFence = false

  return body
    .split('\n')
    .filter(line => {
      if (CODE_FENCE_PATTERN.test(line)) {
        isInCodeFence = !isInCodeFence
        return false
      }
      return !isInCodeFence
    })
    .map(line => line.replace(INLINE_BACKTICKS_PATTERN, ' '))
    .join('\n')
}

const describeSectionLinks = (body, project, kinds) => {
  const matched = Array.from(body.matchAll(REFERENCE_PATTERN)).flatMap(([reference, targetKind, targetId]) => {
    const targetDoc = findReferencedDocument(targetKind, project, targetId, kinds)

    return targetDoc === undefined ? [] : [[reference, targetDoc]]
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

const describeSectionImages = (document, body) => {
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

const describeStepDependencies = section => {
  const stepDependencies = stepDependenciesOf(section)

  return Object.keys(stepDependencies).length === 0 ? {} : { stepDependencies }
}

const findBacklinks = ({ kind, id, path }, kinds) => {
  const backlinks = listDocuments()
    .filter(other => isActive(other) && other.path !== path)
    .filter(other =>
      other.sections.some(section =>
        Array.from(stripCodeAndBackticks(section.body).matchAll(REFERENCE_PATTERN)).some(
          ([, refKind, refId]) =>
            refKind === kind &&
            refId === id &&
            findReferencedDocument(refKind, other.project, refId, kinds)?.path === path,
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
      }
    })

  return backlinks.length === 0 ? undefined : backlinks
}

const summaryOfVersion = version => version && { id: version.id, title: version.title }

const earlierVersionsOf = (version, versionWithId) => {
  const earlier = versionWithId(version?.replaces)

  return earlier === undefined ? [] : [summaryOfVersion(earlier), ...earlierVersionsOf(earlier, versionWithId)]
}

const describeVersions = ({ kind, project, id }) => {
  const versions = listDocuments({ kind, project }).filter(version => version.project === project)
  const versionWithId = versionId => versions.find(version => version.id === versionId)
  const earlierVersions = earlierVersionsOf(versionWithId(id), versionWithId)

  return {
    earlierVersions: earlierVersions.length === 0 ? undefined : earlierVersions,
    replacedBy: summaryOfVersion(versionWithId(versionWithId(id)?.replacedBy)),
  }
}

export const describeDocument = document => {
  const { kind, project, id, path, title, fields, isArchived, sections } = document
  const kinds = allKinds()
  const details = kinds[kind]
  const layoutOf = sectionName => details.sections?.find(sectionLayout => sectionLayout.name === sectionName)

  return {
    kind,
    project,
    id,
    path,
    title,
    fields,
    isArchived,
    changeLog: recordChanges(document),
    ...describeVersions(document),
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
