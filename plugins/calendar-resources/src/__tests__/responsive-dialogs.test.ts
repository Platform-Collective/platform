// SPDX-License-Identifier: EPL-2.0

const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
const { dirname, resolve } = jest.requireActual<{
  dirname: (path: string) => string
  resolve: (...parts: string[]) => string
}>('node:path')

const testPath = expect.getState().testPath
if (testPath === undefined) throw new Error('Missing Jest test path')
const testDirectory = dirname(testPath)

const calendar = resolve(testDirectory, '../components')

test.each([
  ['IntegrationConfigure.svelte', 'min(25rem, calc(100vw - 4rem))'],
  ['ReccurancePopup.svelte', 'min(25rem, calc(100vw - 2rem))'],
  ['UpdateRecInstancePopup.svelte', 'min(30rem, calc(100vw - 2rem))']
])('%s caps its dialog width at the viewport', (file, width) => {
  expect(readFileSync(resolve(calendar, file), 'utf8')).toContain(width)
})

test('the weekly recurrence controls can wrap', () => {
  const component = readFileSync(resolve(calendar, 'ReccurancePopup.svelte'), 'utf8')
  expect(component).toMatch(/class="[^"]*\bflex-wrap\b[^"]*"[^>]*>\s*\{#each weekdays/)
})

test('the resizable picker can shrink below its desktop minimum', () => {
  const theme = readFileSync(resolve(testDirectory, '../../../../packages/theme/styles/popups.scss'), 'utf8')
  expect(theme).toMatch(/&\.width-resizable\s*\{[^}]*min-width: min\(calc\(100vw - 2rem\), 28rem\)/)
})

test('teamspace form rows stack when the viewport is narrow', () => {
  const teamspace = readFileSync(
    resolve(testDirectory, '../../../document-resources/src/components/teamspace/CreateTeamspace.svelte'),
    'utf8'
  )
  expect(teamspace).toMatch(/@media \(max-width: 36rem\)\s*\{\s*\.antiGrid-row\s*\{[^}]*flex-direction: column/)
})
