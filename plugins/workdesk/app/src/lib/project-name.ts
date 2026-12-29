export const projectNameOf = (folderName: string): string => folderName

export const isProjectFolder = (folderName: string): boolean => folderName !== 'Workdesk'

export const matchesProjectQuery = (folderName: string, normalizedSearch: string): boolean =>
  folderName.toLowerCase().includes(normalizedSearch) ||
  folderName.replace(/[-_.]+/g, ' ').toLowerCase().includes(normalizedSearch)
