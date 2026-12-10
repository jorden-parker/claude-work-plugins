import { expect, test } from 'claude-code/testing'

const typedUpdate = {
  command: 'plugin-sync:update',
  args: '',
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
}

const exitedWith = (exitCode: number, stdout: string, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

test('update runs the script and shows its output without starting a turn', async ($, on) => {
  let hasSkillRun = false
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, 'Updated: handoff@claude-work-plugins (user)\n')
  })
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedUpdate)

  expect(hasSkillRun).toBe(false)
  expect(argvRun.at(-1)?.endsWith('/scripts/update-all.sh')).toBe(true)
  expect(answer.text).toBe('Updated: handoff@claude-work-plugins (user)\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('a failed update shows what the script wrote to both streams', async ($, on) => {
  on('process.run', () => exitedWith(1, 'Failed: linter@acme (project)\n', 'jq missing\n'))

  const answer = await $.command.run(typedUpdate)

  expect(answer.text).toBe('Failed: linter@acme (project)\njq missing\n')
  expect(answer.isTextDisplayOnly).toBe(true)
})
