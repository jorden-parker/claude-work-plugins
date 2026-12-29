import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const webDir = join(import.meta.dirname, '..', '..', 'web')
const PRELOAD_RUN_PATTERN = /((?:<link\s+[^>]*rel="preload"[^>]*\/>)+)/g
const SINGLE_LINK_PATTERN = /<link\s+[^>]*\/>/g

if (!existsSync(webDir)) {
  process.exit(0)
}

for (const name of readdirSync(webDir)) {
  if (!name.endsWith('.html')) {
    continue
  }
  const filePath = join(webDir, name)
  const original = readFileSync(filePath, 'utf8')
  const normalized = original.replace(PRELOAD_RUN_PATTERN, run => {
    const links = run.match(SINGLE_LINK_PATTERN)
    if (!links || links.length < 2) {
      return run
    }
    return [...links].sort((a, b) => a.localeCompare(b)).join('')
  })
  if (normalized !== original) {
    writeFileSync(filePath, normalized)
  }
}
