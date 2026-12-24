import { projectNameOf } from '@/lib/project-name'

test.each([
  ['checkout-web', 'Checkout Web'],
  ['acme-api', 'Acme API'],
  ['billing', 'Billing'],
  ['state_of.the-art', 'State of the Art'],
  ['my-iOS-app', 'My iOS App'],
  ['--', '--'],
])('the project %s is shown as %s', (folderName, shownName) => {
  expect(projectNameOf(folderName)).toBe(shownName)
})
