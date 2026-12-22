import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SavedDocument } from '../types'

const PICKUP_COMMAND = 'workdesk:pickup'
const PICKER_PANE = 'workdesk-picker'
const PICKER_HINT = 'Arrows move, Enter picks, Esc cancels.'
const NOTHING_PICKED_TEXT = 'Nothing picked.'
const KIND_PICKED_WITH_NO_ARGUMENTS = 'handoff'
const LISTED_DOCUMENT_PATTERN = /^(\S+) {2}.+?\/([^/]+)\.md {2}(.*?)(?: {2}\[(\d+\/\d+)\])?$/
const REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g
const REFERENCE_TYPED_SO_FAR_PATTERN = /^#(?:([a-z][a-z0-9-]*)(?::([a-z0-9-]*))?)?$/
const EXIT_CODE_WHEN_NOT_A_KIND = 2
const HOTKEYS = '123456789'
const MAX_PICKER_ROWS = 14

const savedDocuments = atom(
  { plugin: 'workdesk', key: 'savedDocuments' } as const,
  [],
  { shape: 'saved-documents-1' },
)

type ListedDocument = SavedDocument & { kind: string }

const parseListedDocuments = (listOutput: string): ListedDocument[] =>
  listOutput.split('\n').flatMap(line => {
    const [, kind, id, title, progress] = LISTED_DOCUMENT_PATTERN.exec(line) ?? []

    return kind !== undefined && id !== undefined && title !== undefined
      ? [{ kind, id, title, ...(progress === undefined ? {} : { progress }) }]
      : []
  })

const describeSavedAt = (documentId: string): string =>
  `${documentId.slice(0, 10)} ${documentId.slice(11, 13)}:${documentId.slice(13, 15)}`

const listSavedDocuments = async ($: EngineInterface, ...onlyOfKind: string[]): Promise<ListedDocument[]> => {
  const listed = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'list', ...onlyOfKind])

  return listed.exitCode === 0 ? parseListedDocuments(listed.stdout) : []
}

const loadAsReference = async ($: EngineInterface, reference: string): Promise<string[]> => {
  const [kind = '', idPart = ''] = reference.slice(1).split(':')
  const shown = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'show', kind, idPart])

  if (shown.exitCode === EXIT_CODE_WHEN_NOT_A_KIND) {
    return []
  }

  return [
    shown.exitCode === 0
      ? `The user's message names this saved ${kind} as ${reference}. It is reference only: answer from it, and do not pick it up or continue its work unless the user asks. It records the state when it was saved.\n\n${shown.stdout}`
      : `${reference} could not be loaded. Tell the user what the workdesk command said:\n${shown.stderr}`,
  ]
}

const isNamedBy = (kindTyped: string, idPartTyped: string | undefined) => (document: ListedDocument): boolean =>
  idPartTyped === undefined
    ? document.kind.startsWith(kindTyped)
    : document.kind === kindTyped && document.id.includes(idPartTyped)

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    const referencesNamed = [...new Set(Array.from(e.text.matchAll(REFERENCE_PATTERN), ([reference]) => reference))]
    const loaded = await Promise.all(referencesNamed.map(reference => loadAsReference($, reference)))
    const references = loaded.flat()

    return references.length === 0 ? next(e) : next({ ...e, context: [...(e.context ?? []), ...references] })
  }).catch(($, e, next) => next(e))

  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const typedSoFar = REFERENCE_TYPED_SO_FAR_PATTERN.exec(e.token)

    if (typedSoFar === null) {
      return next(e)
    }

    const [, kindTyped = '', idPartTyped] = typedSoFar
    const [beneath, documents] = await Promise.all([next(e), listSavedDocuments($)])

    return {
      suggestions: [
        ...documents.filter(isNamedBy(kindTyped, idPartTyped)).map(document => ({
          text: `#${document.kind}:${document.id}`,
          label: document.title,
          description: `${document.kind}${document.progress === undefined ? '' : ` ${document.progress}`} ${describeSavedAt(document.id)}`,
        })),
        ...beneath.suggestions,
      ],
    }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PICKUP_COMMAND }, async ($, e, next) => {
    const words = e.args.trim().split(/\s+/).filter(Boolean)

    if (words.length > 1) {
      return next(e)
    }

    const [kind = KIND_PICKED_WITH_NO_ARGUMENTS] = words
    const documents = await listSavedDocuments($, kind)

    if (documents.length < 2) {
      return next(e)
    }

    await update($, savedDocuments, () => documents)
    const picker = await $.ui.open({
      id: PICKER_PANE,
      title: `Pick up: ${kind}`,
      focus: true,
      closeOnEscape: true,
      holdToasts: true,
      rows: Math.min(documents.length + 1, MAX_PICKER_ROWS),
      wait: true,
    })

    if (!picker.isPlaced) {
      return next(e)
    }

    if (typeof picker.value !== 'string') {
      return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
    }

    return next({ ...e, args: `${kind} ${picker.value}` })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PICKER_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const documents = await read($, savedDocuments)

    return (
      <Box flexDirection="column">
        <Text dimColor>{PICKER_HINT}</Text>
        <Box flexDirection="column" overflowY="scroll">
          {documents.map((document, position) => (
            <Button
              key={document.id}
              plain
              {...(position === 0 ? { autoFocus: true as const } : {})}
              {...(position < HOTKEYS.length ? { hotkey: HOTKEYS.charAt(position) } : {})}
              onPress={() => $.ui.close({ id: PICKER_PANE, value: document.id })}
            >
              {document.title}{document.progress === undefined ? '' : ' '}{document.progress === undefined ? null : <Text dimColor>[{document.progress}]</Text>} <Text dimColor>{describeSavedAt(document.id)}</Text>
            </Button>
          ))}
        </Box>
      </Box>
    )
  })
}
