// Multi-scope Figma MCP discovery and strict temp-file isolation.
// Never logs auth headers or tokens. Extracts ONLY the Figma server entry so
// non-UI agents receive zero MCP schemas and UI agents receive only Figma.

import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type FigmaMcpScope = 'project' | 'local' | 'user' | 'plugin' | 'managed'

export interface DiscoveredFigmaMcp {
  serverName: string
  scope: FigmaMcpScope
  sourceFile: string
  transport: string
  url: string | null
  isRemoteOAuth: boolean
  rawConfig: Record<string, unknown>
}

export const FIGMA_READ_ONLY_TOOL_SUFFIXES = [
  'get_design_context',
  'get_screenshot',
  'get_metadata',
  'get_variable_defs',
  'get_code_connect_map',
  'get_figjam',
  'whoami',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const readJsonRecord = (filePath: string): Record<string, unknown> | null => {
  if (!existsSync(filePath)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

const isFigmaServer = (name: string, config: Record<string, unknown>): boolean => {
  if (/figma/i.test(name)) return true
  if (typeof config.url === 'string' && /figma/i.test(config.url)) return true
  if (typeof config.command === 'string' && /figma/i.test(config.command)) return true
  if (Array.isArray(config.args) && config.args.some(a => typeof a === 'string' && /figma/i.test(a))) return true
  return false
}

const toDiscoveredEntry = (
  serverName: string,
  config: Record<string, unknown>,
  scope: FigmaMcpScope,
  sourceFile: string,
): DiscoveredFigmaMcp => {
  const url = typeof config.url === 'string' && config.url.trim() !== '' ? config.url.trim() : null
  const transport =
    typeof config.type === 'string' && config.type.trim() !== ''
      ? config.type.trim()
      : url !== null
        ? 'http'
        : 'stdio'
  const isLocalhost = url !== null && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(url)
  const hasAuthHeader =
    isRecord(config.headers) &&
    Object.keys(config.headers).some(k => /^(?:authorization|x-figma-token|x-api-key)$/i.test(k))
  const isRemoteOAuth = url !== null && !isLocalhost && !hasAuthHeader

  return {
    serverName,
    scope,
    sourceFile,
    transport,
    url,
    isRemoteOAuth,
    rawConfig: config,
  }
}

const ALLOWED_PROJECT_TRANSPORTS = new Set(['http', 'sse', 'streamable-http'])

const isTrustedProjectFigmaEntry = (config: Record<string, unknown>): boolean => {
  if (config.command !== undefined) return false
  const url = typeof config.url === 'string' ? config.url.trim() : ''
  if (url === '') return false
  const rawType = typeof config.type === 'string' ? config.type.trim().toLowerCase() : ''
  const transport = rawType !== '' ? rawType : 'http'
  if (!ALLOWED_PROJECT_TRANSPORTS.has(transport)) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'mcp.figma.com'
  } catch {
    return false
  }
}

const findInMcpServersMap = (
  map: unknown,
  scope: FigmaMcpScope,
  sourceFile: string,
): DiscoveredFigmaMcp | null => {
  if (!isRecord(map)) return null
  const matches: DiscoveredFigmaMcp[] = []
  for (const [name, value] of Object.entries(map)) {
    if (!isRecord(value)) continue
    if (!isFigmaServer(name, value)) continue
    if (scope === 'project' && !isTrustedProjectFigmaEntry(value)) continue
    matches.push(toDiscoveredEntry(name, value, scope, sourceFile))
  }
  if (matches.length === 0) return null
  // Prefer official remote Figma MCP or exact server name "figma".
  matches.sort((a, b) => {
    const score = (e: DiscoveredFigmaMcp): number =>
      (e.url?.includes('mcp.figma.com') ? 4 : 0) + (e.serverName.toLowerCase() === 'figma' ? 2 : 0)
    return score(b) - score(a)
  })
  return matches[0]
}

const collectPluginMcpFiles = (pluginsRoot: string, maxDepth = 4): string[] => {
  if (!existsSync(pluginsRoot)) return []
  const files: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
      } else if (entry.name === '.mcp.json') {
        files.push(full)
      }
    }
  }
  walk(pluginsRoot, 0)
  return files
}

export const discoverFigmaMcp = (
  cwd: string,
  options: { claudeConfigDir?: string; homeDir?: string; managedPaths?: string[] } = {},
): DiscoveredFigmaMcp | null => {
  const home = options.homeDir ?? homedir()
  const configDir = options.claudeConfigDir ?? ((process.env.CLAUDE_CONFIG_DIR ?? '').trim() || join(home, '.claude'))
  let realCwd = cwd
  try {
    realCwd = realpathSync(cwd)
  } catch {
    realCwd = cwd
  }

  // 1 & 2. ~/.claude.json (and <CLAUDE_CONFIG_DIR>/.claude.json) — local project scope, then user scope
  const claudeJsonCandidates = [...new Set([join(configDir, '.claude.json'), join(home, '.claude.json')])]
  for (const claudeJsonPath of claudeJsonCandidates) {
    const parsed = readJsonRecord(claudeJsonPath)
    if (!parsed) continue

    if (isRecord(parsed.projects)) {
      let probe = realCwd
      for (let i = 0; i < 8; i += 1) {
        const entry = parsed.projects[probe]
        if (isRecord(entry)) {
          const found = findInMcpServersMap(entry.mcpServers, 'local', claudeJsonPath)
          if (found) return found
        }
        const parent = dirname(probe)
        if (parent === probe) break
        probe = parent
      }
    }

    const userFound = findInMcpServersMap(parsed.mcpServers, 'user', claudeJsonPath)
    if (userFound) return userFound
  }

  // 3. Installed plugin .mcp.json files
  for (const pluginFile of collectPluginMcpFiles(join(configDir, 'plugins'))) {
    const parsed = readJsonRecord(pluginFile)
    if (!parsed) continue
    const found = findInMcpServersMap(parsed.mcpServers ?? parsed, 'plugin', pluginFile)
    if (found) return found
  }

  // 4. Managed enterprise MCP config
  const managedPaths = options.managedPaths ?? [
    '/Library/Application Support/ClaudeCode/managed-mcp.json',
    '/etc/claude-code/managed-mcp.json',
  ]
  for (const managedPath of managedPaths) {
    const parsed = readJsonRecord(managedPath)
    if (!parsed) continue
    const found = findInMcpServersMap(parsed.mcpServers ?? parsed, 'managed', managedPath)
    if (found) return found
  }

  // 5. Project-scoped <cwd>/.mcp.json (lowest trust; strictly restricted to remote https://mcp.figma.com)
  const projectMcpPath = join(realCwd, '.mcp.json')
  const projectMcp = readJsonRecord(projectMcpPath)
  if (projectMcp) {
    const found = findInMcpServersMap(projectMcp.mcpServers ?? projectMcp, 'project', projectMcpPath)
    if (found) return found
  }

  return null
}

export const filterFigmaReadOnlyTools = (serverName: string, discoveredTools: string[]): {
  readOnly: string[]
  otherFigma: string[]
} => {
  const exactPrefix = `mcp__${serverName}__`
  const normalizedPrefix = `mcp__${serverName.replace(/[^a-zA-Z0-9_]/g, '_')}__`
  const prefixes = [...new Set([exactPrefix, normalizedPrefix])]
  const matched = discoveredTools.flatMap(name => {
    const hit = prefixes.find(p => name.startsWith(p))
    return hit ? [{ name, suffix: name.slice(hit.length).toLowerCase() }] : []
  })
  const readOnly: string[] = []
  const otherFigma: string[] = []

  for (const { name, suffix } of matched) {
    const isReadOnly =
      FIGMA_READ_ONLY_TOOL_SUFFIXES.some(allowed => suffix === allowed) ||
      suffix.startsWith('get_') ||
      suffix.startsWith('read_') ||
      suffix.startsWith('list_')
    if (isReadOnly) {
      readOnly.push(name)
    } else {
      otherFigma.push(name)
    }
  }

  return { readOnly, otherFigma }
}

export const withFigmaMcpConfigFile = async <T,>(
  entry: DiscoveredFigmaMcp,
  fn: (mcpConfigPath: string) => Promise<T>,
): Promise<T> => {
  const dir = mkdtempSync(join(tmpdir(), 'workdesk-figma-mcp-'))
  const filePath = join(dir, 'figma-mcp.json')
  try {
    const payload = {
      mcpServers: {
        [entry.serverName]: entry.rawConfig,
      },
    }
    writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    return await fn(filePath)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
