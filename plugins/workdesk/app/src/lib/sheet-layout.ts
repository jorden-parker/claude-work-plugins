type Placed = { body: string; emphasis?: string; progress?: { total: number } }

const NEEDS_WIDTH_PATTERN = /^\s*(\||```|~~~)|!\[/m
const LONGEST_SHORT_TEXT = 1200

const isShort = ({ body, emphasis, progress }: Placed) =>
  emphasis !== 'lead' && (progress?.total ?? 0) === 0 && body.length <= LONGEST_SHORT_TEXT && !NEEDS_WIDTH_PATTERN.test(body)

export const pairShortSections = (sections: Placed[]) => {
  const isPaired = sections.map(() => false)

  sections.forEach((section, position) => {
    if (position > 0 && !isPaired[position - 1] && isShort(section) && isShort(sections[position - 1])) {
      isPaired[position - 1] = true
      isPaired[position] = true
    }
  })

  return isPaired
}
