import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, relative, resolve } from 'node:path'

const runGitAt = (cwd: string, ...args: string[]): string => {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })

  return ran.status === 0 ? ran.stdout.trim() : ''
}

const repositoryDirOf = (gitCommonDir: string): string =>
  basename(gitCommonDir).startsWith('.') ? dirname(gitCommonDir) : gitCommonDir.replace(/\.git$/, '')

export const projectNameOf = (folderName: string): string => folderName.replace(/[^A-Za-z0-9._-]/g, '-')

const resolveRealPaths = (requested: string): { realExisting: string; realRequested: string } => {
  let existing = requested

  while (!existsSync(existing) && dirname(existing) !== existing) {
    existing = dirname(existing)
  }

  const realExisting = realpathSync(existing)

  return { realExisting, realRequested: resolve(realExisting, relative(existing, requested)) }
}

export const resolveProjectDir = (cwd = process.cwd()): string => {
  const { realExisting, realRequested } = resolveRealPaths(resolve(cwd))
  const commonDir = runGitAt(realExisting, 'rev-parse', '--path-format=absolute', '--git-common-dir')

  if (commonDir !== '') {
    return repositoryDirOf(realpathSync(commonDir))
  }

  for (let folder = realExisting; dirname(folder) !== folder; folder = dirname(folder)) {
    const bareDir = resolve(folder, '.bare')

    if (existsSync(bareDir) && runGitAt(bareDir, 'rev-parse', '--is-bare-repository') === 'true') {
      return folder
    }
  }

  return realRequested
}

export const resolveProjectName = (cwd?: string): string => projectNameOf(basename(resolveProjectDir(cwd)))

const gitProbeDirOf = (projectDir: string): string => {
  const bareDir = resolve(projectDir, '.bare')

  return existsSync(bareDir) ? bareDir : projectDir
}

export const runGitInProject = (projectDir: string, ...args: string[]): string =>
  runGitAt(gitProbeDirOf(projectDir), ...args)

export const gitCommonDirOf = (projectDir: string): string | undefined => {
  const commonDir = runGitInProject(projectDir, 'rev-parse', '--path-format=absolute', '--git-common-dir')

  return commonDir === '' ? undefined : realpathSync(commonDir)
}

let removedFolder: string | undefined

/** The folder the command was started in, when that folder is gone. */
export const removedFolderOfSession = (): string | undefined => removedFolder
export const forgetRemovedFolder = (): void => {
  removedFolder = undefined
}

export interface LeftRemovedFolder {
  folder: string
  mainFolder: string | undefined
}

/**
 * Leaves a folder that was removed, such as an old worktree, for the main folder of its repository.
 * Without this, every use of the current folder fails. Returns undefined when the folder is there.
 */
export const leaveRemovedFolder = (findSavedMainFolder: (removedFolder: string) => string | undefined): LeftRemovedFolder | undefined => {
  try {
    process.cwd()
    return undefined
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }

  const shellFolder = process.env.PWD

  if (shellFolder === undefined || shellFolder === '') {
    process.chdir(homedir())
    removedFolder = 'unknown'
    return { folder: 'the current folder', mainFolder: undefined }
  }
  if (existsSync(shellFolder)) {
    process.chdir(shellFolder)
    return undefined
  }

  removedFolder = resolveRealPaths(resolve(shellFolder)).realRequested

  const surrounding = resolveProjectDir(removedFolder)
  const isSurroundedByRepository =
    existsSync(surrounding) && surrounding !== realpathSync(homedir()) && gitCommonDirOf(surrounding) !== undefined
  const mainFolder = findSavedMainFolder(removedFolder) ?? (isSurroundedByRepository ? surrounding : undefined)

  process.chdir(mainFolder ?? homedir())

  return { folder: removedFolder, mainFolder }
}

export const worktreeDirsOf = (projectDir: string): string[] => {
  const worktrees = runGitInProject(projectDir, 'worktree', 'list', '--porcelain', '-z')

  return worktrees.split('\0').flatMap(line => (line.startsWith('worktree ') ? [line.slice(9)] : []))
}
