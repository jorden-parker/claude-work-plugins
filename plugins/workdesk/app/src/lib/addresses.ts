export type Selection = { kind?: string; project?: string }
export type DocumentIdentity = { kind: string; project: string; id: string }

export const indexAddress = ({ kind, project }: Selection) => {
  const query = new URLSearchParams({
    ...(kind === undefined ? {} : { kind }),
    ...(project === undefined ? {} : { project }),
  }).toString()

  return query === '' ? '/' : `/?${query}`
}

export const documentAddress = ({ kind, project, id }: DocumentIdentity) =>
  `/doc?${new URLSearchParams({ kind, project, id })}`

export const readDocumentIdentity = (query: Pick<URLSearchParams, 'get'> | null): DocumentIdentity | undefined => {
  const [kind, project, id] = ['kind', 'project', 'id'].map(name => query?.get(name))

  return kind && project && id ? { kind, project, id } : undefined
}

export const resumeCommandFor = ({ kind, id }: Pick<DocumentIdentity, 'kind' | 'id'>) => {
  if (kind === 'plan') {
    return `/workdesk:build ${id}`
  }
  if (kind === 'handoff') {
    return `/workdesk:pickup ${id}`
  }

  return `/workdesk:pickup ${kind} ${id}`
}
