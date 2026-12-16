export type Selection = { kind?: string; project?: string }

export const indexAddress = ({ kind, project }: Selection) => {
  const query = new URLSearchParams({
    ...(kind === undefined ? {} : { kind }),
    ...(project === undefined ? {} : { project }),
  }).toString()

  return query === '' ? '/' : `/?${query}`
}
