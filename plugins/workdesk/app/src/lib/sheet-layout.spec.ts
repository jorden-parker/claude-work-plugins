import { pairShortSections } from '@/lib/sheet-layout'

const short = { body: '- One fact.' }
const table = { body: '| Risk | Step |\n| --- | --- |\n| Old queue | Step 5 |' }

test('two short sections in a row share a row of the sheet, and one left over keeps the whole width', () => {
  expect(pairShortSections([short, short, short, table, short])).toEqual([true, true, false, false, false])
})

test.each([
  ['a table', table],
  ['a code block', { body: 'Run it:\n\n```\nnpm test\n```' }],
  ['a screenshot', { body: '![The page](shot.png)' }],
  ['a checklist', { body: '- [ ] Do it', progress: { done: 0, total: 1 } }],
  ['the lead', { body: 'What is wanted.', emphasis: 'lead' }],
  ['a long text', { body: 'word '.repeat(400) }],
])('%s keeps the whole width', (_name, wide) => {
  expect(pairShortSections([wide, short, short])).toEqual([false, true, true])
})
