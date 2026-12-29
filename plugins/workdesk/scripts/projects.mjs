import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, relative, resolve } from 'node:path'

const runGitAt = (cwd, ...args) => {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })

  return ran.status === 0 ? ran.stdout.trim() : ''
}

const repositoryDirOf = gitCommonDir =>
  basename(gitCommonDir).startsWith('.') ? dirname(gitCommonDir) : gitCommonDir.replace(/\.git$/, '')

export const projectNameOf = folderName => folderName.replace(/[^A-Za-z0-9._-]/g, '-')

// A session may have been recorded in a worktree which has since been removed.
const resolveRealPaths = requested => {
  let existing = requested

  while (!existsSync(existing) && dirname(existing) !== existing) {
    existing = dirname(existing)
  }

  const realExisting = realpathSync(existing)

  return { realExisting, realRequested: resolve(realExisting, relative(existing, requested)) }
}

export const resolveProjectDir = (cwd = process.cwd()) => {
  const { realExisting, realRequested } = resolveRealPaths(resolve(cwd))
  const commonDir = runGitAt(realExisting, 'rev-parse', '--path-format=absolute', '--git-common-dir')

  if (commonDir !== '') {
    return repositoryDirOf(realpathSync(commonDir))
  }

  // A bare repository can have an outer folder with no checkout of its own.
  // Recognize its container, including the former path of a removed worktree.
  for (let folder = realExisting; dirname(folder) !== folder; folder = dirname(folder)) {
    const bareDir = resolve(folder, '.bare')

    if (existsSync(bareDir) && runGitAt(bareDir, 'rev-parse', '--is-bare-repository') === 'true') {
      return folder
    }
  }

  return realRequested
}

export const resolveProjectName = cwd => projectNameOf(basename(resolveProjectDir(cwd)))

const gitProbeDirOf = projectDir => {
  const bareDir = resolve(projectDir, '.bare')

  return existsSync(bareDir) ? bareDir : projectDir
}

export const runGitInProject = (projectDir, ...args) => runGitAt(gitProbeDirOf(projectDir), ...args)

export const gitCommonDirOf = projectDir => {
  const commonDir = runGitInProject(projectDir, 'rev-parse', '--path-format=absolute', '--git-common-dir')

  return commonDir === '' ? undefined : realpathSync(commonDir)
}

let removedFolder

/** The folder the command was started in, when that folder is gone. */
export const removedFolderOfSession = () => removedFolder
export const forgetRemovedFolder = () => {
  removedFolder = undefined
}

/**
 * Leaves a folder that was removed, such as an old worktree, for the main folder of its repository.
 * Without this, every use of the current folder fails. Returns undefined when the folder is there.
 */
export const leaveRemovedFolder = findSavedMainFolder => {
  try {
    process.cwd()
    return undefined
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error
    }
  }

  // The shell still knows the path that the folder had.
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

  // The home folder may be a repository of settings, which says nothing about a folder that was in it.
  const surrounding = resolveProjectDir(removedFolder)
  const isSurroundedByRepository =
    existsSync(surrounding) && surrounding !== realpathSync(homedir()) && gitCommonDirOf(surrounding) !== undefined
  const mainFolder = findSavedMainFolder(removedFolder) ?? (isSurroundedByRepository ? surrounding : undefined)

  process.chdir(mainFolder ?? homedir())

  return { folder: removedFolder, mainFolder }
}

export const worktreeDirsOf = projectDir => {
  const worktrees = runGitInProject(projectDir, 'worktree', 'list', '--porcelain', '-z')

  return worktrees.split('\0').flatMap(line => line.startsWith('worktree ') ? [line.slice(9)] : [])
}
