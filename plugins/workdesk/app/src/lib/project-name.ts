const SMALL_WORDS = new Set('a an and as at by for from in of on or the to with'.split(' '))
const ACRONYMS = new Set(
  'ai api aws cd ci cli cms crm css csv db etl gcp hr html http id io ip json jwt ml pdf qa sdk seo sql sso tv ui url ux vpn xml yaml'.split(
    ' ',
  ),
)

const toTitleWord = (word: string, position: number, words: string[]): string => {
  if (word !== word.toLowerCase()) {
    return word
  }
  if (ACRONYMS.has(word)) {
    return word.toUpperCase()
  }
  if (SMALL_WORDS.has(word) && position > 0 && position < words.length - 1) {
    return word
  }

  return word.charAt(0).toUpperCase() + word.slice(1)
}

export const projectNameOf = (folderName: string): string => {
  const words = folderName.split(/[-_.\s]+/).filter(word => word !== '')

  return words.length === 0 ? folderName : words.map(toTitleWord).join(' ')
}
