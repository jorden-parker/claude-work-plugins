import { isProjectFolder, matchesProjectQuery, projectNameOf } from '@/lib/project-name'

test.each([
  ['checkout-web', 'checkout-web'],
  ['acme-api', 'acme-api'],
  ['billing', 'billing'],
  ['state_of.the-art', 'state_of.the-art'],
  ['my-iOS-app', 'my-iOS-app'],
  ['Workdesk', 'Workdesk'],
])('the project %s is shown verbatim as %s', (folderName, shownName) => {
  expect(projectNameOf(folderName)).toBe(shownName)
})

test('isProjectFolder treats Workdesk as the shared folder', () => {
  expect(isProjectFolder('checkout-web')).toBe(true)
  expect(isProjectFolder('Workdesk')).toBe(false)
})

test('matchesProjectQuery matches exact names and space-separated queries', () => {
  expect(matchesProjectQuery('acme-api', 'acme-api')).toBe(true)
  expect(matchesProjectQuery('acme-api', 'acme api')).toBe(true)
  expect(matchesProjectQuery('state_of.the-art', 'state of the art')).toBe(true)
  expect(matchesProjectQuery('checkout-web', 'billing')).toBe(false)
})
