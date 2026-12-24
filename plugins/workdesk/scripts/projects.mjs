import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

const runGitAt = (cwd, ...args) => {
  const ran = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })

  return ran.status === 0 ? ran.stdout.trim() : ''
}

const repositoryDirOf = gitCommonDir =>
  basename(gitCommonDir).startsWith('.') ? dirname(gitCommonDir) : gitCommonDir.replace(/\.git$/, '')

export const projectNameOf = folderName => folderName.replace(/[^A-Za-z0-9._-]/g, '-')

export const resolveProjectDir = (cwd = process.cwd()) => {
  const requested = resolve(cwd)
  let existing = requested

  // A session may have been recorded in a worktree which has since been removed.
  while (!existsSync(existing) && dirname(existing) !== existing) {
    existing = dirname(existing)
  }

  const realExisting = realpathSync(existing)
  const realRequested = resolve(realExisting, relative(existing, requested))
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

export const worktreeDirsOf = projectDir => {
  const bareDir = resolve(projectDir, '.bare')
  const probeDir = existsSync(bareDir) ? bareDir : projectDir
  const worktrees = runGitAt(probeDir, 'worktree', 'list', '--porcelain', '-z')

  return worktrees.split('\0').flatMap(line => line.startsWith('worktree ') ? [line.slice(9)] : [])
}
