import { expect, test } from 'claude-code/testing'

const typedOpen = (args: string) => ({
  command: 'workdesk:open',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
})

const exitedWith = (exitCode: number, stdout: string, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

test('open starts the web app and shows its address without starting a turn', async ($, on) => {
  let hasSkillRun = false
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, 'Workdesk: http://127.0.0.1:4747/\n')
  })
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedOpen(''))

  expect(hasSkillRun).toBe(false)
  expect(argvRun.at(-2)?.endsWith('/scripts/workdesk.mjs')).toBe(true)
  expect(argvRun.at(-1)).toBe('open')
  expect(answer.text).toBe('Workdesk: http://127.0.0.1:4747/\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('open stop stops the web app', async ($, on) => {
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, 'Workdesk stopped.\n')
  })

  const answer = await $.command.run(typedOpen(' stop '))

  expect(argvRun.at(-1)).toBe('stop')
  expect(answer.text).toBe('Workdesk stopped.\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('open install installs the command for the terminal', async ($, on) => {
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, 'Installed workdesk 0.2.0:\n')
  })

  const answer = await $.command.run(typedOpen('install'))

  expect(argvRun.at(-1)).toBe('install')
  expect(answer.text).toBe('Installed workdesk 0.2.0:\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('a start that fails shows what the script wrote to both streams', async ($, on) => {
  on('process.run', () => exitedWith(1, '', 'Port 4747 is in use by another program.\n'))

  const answer = await $.command.run(typedOpen(''))

  expect(answer.text).toBe('Port 4747 is in use by another program.\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('open typed with anything else runs the skill as typed and no script', async ($, on) => {
  let ranProcessCount = 0
  let argsTheSkillReceived: string | undefined
  on('process.run', () => {
    ranProcessCount += 1

    return exitedWith(0, '')
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  for (const args of ['the ticket I just drafted', 'constructor']) {
    const answer = await $.command.run(typedOpen(args))

    expect(argsTheSkillReceived).toBe(args)
    expect(answer.text).toBe('skill ran')
  }
  expect(ranProcessCount).toBe(0)
})
