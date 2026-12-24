import { describeTimeLeft } from '@/lib/time-left'

test('the time left adds up the estimates of the steps that are not done', () => {
  const steps = [
    '- [x] 1. **Add the middleware** (about 15 minutes)',
    '- [ ] 2. Remove the old check. About 45 minutes.',
    '- [ ] 3. Watch it for a day (about 1.5 hours)',
    '  - [ ] A subtask (about 3 hours)',
    '- [ ] 4. Tell support (about 1 hour 5 minutes)',
  ].join('\n')

  expect(describeTimeLeft(steps)).toBe('About 3 h 20 min left')
})

test.each([
  ['- [ ] Write it (about half an hour)', 'About 30 min left'],
  ['- [ ] Write it (about an hour)', 'About 1 h left'],
  ['- [ ] Write it (about half a day)', 'About 4 h left'],
  ['- [ ] Write it (about 1 day)', 'About 8 h left'],
  ['- [ ] Write it (20 to 30 min)', 'About 30 min left'],
  ['- [ ] Write it (~2 h)', 'About 2 h left'],
  ['- [ ] Add middleware: 20 min', 'About 20 min left'],
  ['- [ ] 1. 20 min: Add middleware', 'About 20 min left'],
  ['- [ ] Set TTL (about 24 hours) (about 15 min)', 'About 15 min left'],
])('%s is read as an estimate', (step, timeLeft) => {
  expect(describeTimeLeft(step)).toBe(timeLeft)
})

test.each([
  '- [ ] Set cache TTL (about 24 hours)',
  '- [ ] Increase timeout (30 seconds)',
  '- [ ] Increase timeout (about 45 seconds)',
  '- [ ] Expire cookie (about 30 days)',
  '- [ ] Run load test (about 12 hours)',
])('ignores technical duration mention: %s', step => {
  expect(describeTimeLeft(step)).toBeUndefined()
})

test('when a step has no estimate, the sum is the least it takes', () => {
  expect(describeTimeLeft('- [ ] Write it (about 20 minutes)\n- [ ] Watch the error rate for a day.')).toBe('At least 20 min left')
})

test('nothing is said when no step that is left has an estimate, or a code block only looks like a list', () => {
  expect(describeTimeLeft('- [x] Write it (about 20 minutes)\n- [ ] Send it')).toBeUndefined()
  expect(describeTimeLeft('```\n- [ ] Write it (about 20 minutes)\n```')).toBeUndefined()
})
