import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_DIR = join(PLUGIN_DIR, '..', '..')
const SKILLS_DIR = join(PLUGIN_DIR, 'skills')
const LAYOUTS_DIR = join(PLUGIN_DIR, 'layouts')
const HOOKS_DIR = join(PLUGIN_DIR, 'hooks')

const readSkill = name => readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8')

const readHooksSource = () =>
  readdirSync(HOOKS_DIR)
    .filter(name => /\.(?:ts|tsx)$/.test(name) && !name.includes('.test.'))
    .sort()
    .map(name => readFileSync(join(HOOKS_DIR, name), 'utf8'))
    .join('\n')

const extractSection = (text, heading) => {
  const index = text.indexOf(heading)
  assert.notEqual(index, -1, `missing heading "${heading}"`)
  const rest = text.slice(index)
  const nextHeading = rest.slice(heading.length).search(/\n##?#? |\nPipe the /)
  return (nextHeading === -1 ? rest : rest.slice(0, heading.length + nextHeading)).trim()
}

const skills = readdirSync(SKILLS_DIR)
  .filter(name => existsSync(join(SKILLS_DIR, name, 'SKILL.md')))
  .sort()

const layouts = readdirSync(LAYOUTS_DIR)
  .filter(name => name.endsWith('.json'))
  .map(name => name.replace(/\.json$/, ''))
  .sort()

const readLayoutJson = kind => JSON.parse(readFileSync(join(LAYOUTS_DIR, `${kind}.json`), 'utf8'))

test('every skill is listed in marketplace.json and both READMEs', () => {
  const marketplace = JSON.parse(readFileSync(join(REPO_DIR, '.claude-plugin', 'marketplace.json'), 'utf8'))
  const description = marketplace.plugins[0].description
  const rootReadme = readFileSync(join(REPO_DIR, 'README.md'), 'utf8')
  const pluginReadme = readFileSync(join(PLUGIN_DIR, 'README.md'), 'utf8')

  for (const skill of skills) {
    const command = `/workdesk:${skill}`
    assert.ok(description.includes(command), `.claude-plugin/marketplace.json is missing ${command}`)
    assert.ok(rootReadme.includes(command), `README.md is missing ${command}`)
    assert.ok(pluginReadme.includes(command), `plugins/workdesk/README.md is missing ${command}`)
  }
})

test('every layout has a matching skill, pickup listing, and autocomplete entry', () => {
  const pickupSkill = readSkill('pickup')
  const hooksSource = readHooksSource()
  const pickupStart = hooksSource.indexOf("typedAs: ['/workdesk:pickup'")
  assert.notEqual(pickupStart, -1, 'hooks must define /workdesk:pickup words')
  const pickupWordsStart = hooksSource.indexOf('words: [', pickupStart)
  const pickupEnd = hooksSource.indexOf('],', pickupWordsStart)
  const pickupBlock = hooksSource.slice(pickupWordsStart, pickupEnd)

  for (const kind of layouts) {
    assert.ok(skills.includes(kind), `layout "${kind}" is missing skills/${kind}/SKILL.md`)
    assert.ok(pickupSkill.includes(kind), `skills/pickup/SKILL.md is missing "${kind}"`)
    assert.ok(pickupBlock.includes(`'${kind}'`), `hooks /workdesk:pickup autocomplete is missing "${kind}"`)
  }
})

test('shared SKILL.md sections stay word-for-word identical', () => {
  const tickSkills = ['plan', 'handoff', 'log']
  const tickReference = extractSection(readSkill(tickSkills[0]), '### Tick each item when it is done')
  for (const skill of tickSkills.slice(1)) {
    assert.equal(
      extractSection(readSkill(skill), '### Tick each item when it is done'),
      tickReference,
      `${skill}/SKILL.md "### Tick each item when it is done" drifted from plan/SKILL.md`,
    )
  }

  const namesReference = extractSection(readSkill('plan'), '### Names, spelling and grammar')
  assert.ok(
    namesReference.includes('in titles and body') && namesReference.includes('never capitalise or title-case them'),
    'plan/SKILL.md must keep the explicit no-capitalisation project-name rule for titles and body',
  )
  const screenshotsReference = extractSection(readSkill('plan'), '### Screenshots')
  for (const kind of layouts) {
    const skillText = readSkill(kind)
    assert.equal(
      extractSection(skillText, '### Names, spelling and grammar'),
      namesReference,
      `${kind}/SKILL.md "### Names, spelling and grammar" drifted from plan/SKILL.md`,
    )
    assert.equal(
      extractSection(skillText, '### Screenshots'),
      screenshotsReference,
      `${kind}/SKILL.md "### Screenshots" drifted from plan/SKILL.md`,
    )
  }

  const ownableKinds = layouts.filter(kind => {
    const layout = readLayoutJson(kind)
    return !layout.isPersonal && !layout.hasRawFolder && kind !== 'voice' && kind !== 'goals' && kind !== 'day' && kind !== 'progress'
  })
  const belongsReference = extractSection(readSkill('plan'), '### Where the document belongs')
  for (const kind of ownableKinds) {
    const skillText = readSkill(kind)
    assert.equal(
      extractSection(skillText, '### Where the document belongs'),
      belongsReference,
      `${kind}/SKILL.md "### Where the document belongs" drifted from plan/SKILL.md`,
    )
  }

  for (const skill of ['plan', 'handoff']) {
    assert.ok(readSkill(skill).includes('**Never quote the user.**'), `${skill}/SKILL.md must include **Never quote the user.**`)
  }
  assert.ok(readSkill('tidy').includes('**No quotes of the user**'), 'tidy/SKILL.md must include **No quotes of the user**')

  const loopbackLine = line => line.includes('For local loopback apps (`localhost`, `127.0.0.1`, `[::1]`)')
  const planLoopback = readSkill('plan').split('\n').find(loopbackLine)
  const handoffLoopback = readSkill('handoff').split('\n').find(loopbackLine)
  assert.ok(planLoopback, 'plan/SKILL.md must specify loopback browser rule')
  assert.equal(handoffLoopback, planLoopback, 'handoff/SKILL.md loopback browser bullet drifted from plan/SKILL.md')
})

test('auto-handoff defaults match between claude-settings.mjs and hooks', () => {
  const settingsScript = readFileSync(join(PLUGIN_DIR, 'scripts', 'claude-settings.mjs'), 'utf8')
  const hooksSource = readHooksSource()

  const settingsTokens = /WORKDESK_AUTO_HANDOFF_TOKENS:\s*'(\d+)'/.exec(settingsScript)?.[1]
  const settingsPct = /WORKDESK_AUTO_HANDOFF_PCT:\s*'(\d+)'/.exec(settingsScript)?.[1]
  const hookTokens = /DEFAULT_AUTO_HANDOFF_TOKENS\s*=\s*([\d_]+)/.exec(hooksSource)?.[1]?.replaceAll('_', '')
  const hookPct = /DEFAULT_AUTO_HANDOFF_PCT\s*=\s*([\d_]+)/.exec(hooksSource)?.[1]?.replaceAll('_', '')

  assert.ok(settingsTokens && hookTokens, 'expected auto-handoff token defaults in both files')
  assert.ok(settingsPct && hookPct, 'expected auto-handoff percent defaults in both files')
  assert.equal(settingsTokens, hookTokens, 'WORKDESK_AUTO_HANDOFF_TOKENS drifted between claude-settings.mjs and hooks')
  assert.equal(settingsPct, hookPct, 'WORKDESK_AUTO_HANDOFF_PCT drifted between claude-settings.mjs and hooks')
})

test('model-invocable skill menu stays minimal and compact', () => {
  const frontMatterOf = text => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  const modelInvocable = []
  let descriptionBytes = 0

  for (const skill of skills) {
    const fm = frontMatterOf(readSkill(skill))
    if (/^disable-model-invocation:\s*true$/m.test(fm)) continue
    modelInvocable.push(skill)
    const descMatch = /^description:\s*(.*)$/m.exec(fm)
    assert.ok(descMatch, `${skill}/SKILL.md must declare a description`)
    descriptionBytes += Buffer.byteLength(descMatch[1], 'utf8')
  }

  assert.deepEqual(modelInvocable, ['doc', 'handoff', 'log', 'pickup', 'plan', 'review', 'verify'])
  assert.ok(descriptionBytes <= 1400, `model-invocable description bytes ${descriptionBytes} exceeded 1400`)
})

test('skills and subagents declare explicit model, effort, and turn limits', () => {
  const frontMatterOf = text => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  const reviewFm = frontMatterOf(readSkill('review'))
  const organiseFm = frontMatterOf(readSkill('organise'))

  assert.match(reviewFm, /^context:\s*fork$/m)
  assert.match(reviewFm, /^model:\s*sonnet$/m)
  assert.match(organiseFm, /^model:\s*haiku$/m)

  for (const agent of ['plan-reader.md', 'plan-scout.md', 'focused-verifier.md', 'ui-critic.md']) {
    const agentFm = frontMatterOf(readFileSync(join(PLUGIN_DIR, 'agents', agent), 'utf8'))
    assert.match(agentFm, /^effort:\s*low$/m, `${agent} must declare effort: low`)
    assert.match(agentFm, /^maxTurns:\s*\d+$/m, `${agent} must declare maxTurns`)
  }
  for (const agent of ['hard-step.md', 'plan-updater.md', 'build-verifier.md', 'step-worker.md']) {
    const agentFm = frontMatterOf(readFileSync(join(PLUGIN_DIR, 'agents', agent), 'utf8'))
    assert.match(agentFm, /^effort:\s*(?:low|medium)$/m, `${agent} must declare effort: low or medium`)
    assert.match(agentFm, /^maxTurns:\s*\d+$/m, `${agent} must declare maxTurns`)
  }
})

test('workdesk:focus output style is opt-in, compact, ADHD-friendly, keeps coding instructions, and is documented', () => {
  const stylePath = join(PLUGIN_DIR, 'output-styles', 'focus.md')
  assert.ok(existsSync(stylePath), 'output-styles/focus.md must exist')
  assert.ok(!existsSync(join(PLUGIN_DIR, 'output-styles', 'terse.md')), 'legacy output-styles/terse.md must be removed')
  const content = readFileSync(stylePath, 'utf8')
  const fm = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? ''

  assert.match(fm, /^name:\s*focus$/m)
  assert.match(fm, /^description:\s*.+$/m)
  assert.match(fm, /^keep-coding-instructions:\s*true$/m)
  assert.doesNotMatch(fm, /^force-for-plugin:\s*true$/m, 'plugin output style must remain opt-in')
  assert.ok(Buffer.byteLength(content, 'utf8') <= 2200, 'focus.md must stay compact in the system prompt')
  assert.match(content, /before or between tool calls/i, 'must suppress inter-tool narration')
  assert.match(content, /bold 1–3 word lead-ins/i, 'must enforce scannable bold lead-in anchors')
  assert.match(content, /Recommended:/i, 'must bound choices with a recommendation')
  assert.match(content, /saved Workdesk documents/i, 'must carve out saved Workdesk documents')
  assert.match(content, /chat replies only/i, 'must scope compression to chat replies')

  const rootReadme = readFileSync(join(REPO_DIR, 'README.md'), 'utf8')
  const pluginReadme = readFileSync(join(PLUGIN_DIR, 'README.md'), 'utf8')
  assert.ok(rootReadme.includes('workdesk:focus'), 'README.md must document workdesk:focus')
  assert.ok(pluginReadme.includes('workdesk:focus'), 'plugins/workdesk/README.md must document workdesk:focus')
})

test('draft, ticket, and pickup skills avoid redundant chat echoes when the Workdesk app opens', () => {
  const draftSkill = readSkill('draft')
  assert.ok(draftSkill.includes('Not opened in the app:'), 'draft skill falls back to inline text when app fails to open')
  assert.ok(draftSkill.includes('Only echo `## Text` in chat when'), 'draft skill skips unconditional verbatim chat echo')
  assert.doesNotMatch(draftSkill, /Then show the user the text itself, whole/)

  const ticketSkill = readSkill('ticket')
  assert.ok(ticketSkill.includes('Not opened in the app:'), 'ticket skill falls back to inline table/description when app fails to open')
  assert.ok(ticketSkill.includes('Only echo the full field table'), 'ticket skill skips unconditional table + description echo')
  assert.doesNotMatch(ticketSkill, /Then show the draft in your reply:/)

  const pickupSkill = readSkill('pickup')
  assert.ok(pickupSkill.includes('1–2 lines'), 'pickup skill uses a 1–2 line read-back when continuing immediately')
  assert.ok(pickupSkill.includes('skip a bullet-by-bullet summary'), 'pickup skill avoids bullet-by-bullet recap on immediate continue')
})
