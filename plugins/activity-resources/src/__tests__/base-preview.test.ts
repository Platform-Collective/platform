/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { PersonId } from '@hcengineering/core'
import { tick, type SvelteComponent } from 'svelte'
import BasePreview from '../components/BasePreview.svelte'

jest.mock(
  '@hcengineering/activity',
  () => ({
    __esModule: true,
    default: { extension: { ActivityEmployeePresenter: 'activityEmployeePresenter' }, icon: { Activity: 'activity' } }
  }),
  { virtual: true }
)
jest.mock('@hcengineering/contact', () => ({}), { virtual: true })
jest.mock(
  '@hcengineering/contact-resources',
  () => ({
    Avatar: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    SystemAvatar: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    getPersonByPersonIdCb: (account: PersonId, onPerson: (person: { name: string }) => void) => {
      if (account === 'pending') return
      onPerson({ name: 'A very long activity sender name that cannot fit in a narrow preview' })
    }
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/core',
  () => ({
    __esModule: true,
    default: { string: { System: 'System' } }
  }),
  { virtual: true }
)
jest.mock('@hcengineering/platform', () => ({ getEmbeddedLabel: (label: string) => label }), { virtual: true })
jest.mock(
  '@hcengineering/presentation',
  () => ({
    ComponentExtensions: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    LiteMessageViewer: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    getClient: () => ({ getHierarchy: () => ({ getClass: () => ({ label: 'Document' }) }) })
  }),
  { virtual: true }
)
jest.mock('@hcengineering/text', () => ({ markupToText: (markup: string) => markup }), { virtual: true })
jest.mock(
  '@hcengineering/ui',
  () => ({
    Icon: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    Label: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    TimeSince: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    resizeObserver: (element: HTMLElement, onResize: (element: HTMLElement) => void) => {
      onResize(element)
      return { destroy: jest.fn() }
    },
    tooltip: () => ({ destroy: jest.fn() })
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/view-resources',
  () => ({
    classIcon: () => 'activity',
    DocNavLink: jest.requireActual('./fixtures/BasePreviewStub.svelte').default
  }),
  { virtual: true }
)

const longMessage = 'unbroken-activity-message-'.repeat(12)
const longSenderName = 'A very long activity sender name that cannot fit in a narrow preview'
const timestamp = 1767225600000
let previewWidth = 300
let component: SvelteComponent | undefined

async function mountPreview (width: number): Promise<HTMLElement> {
  previewWidth = width
  const target = document.createElement('div')
  document.body.appendChild(target)
  component = new BasePreview({
    target,
    props: { account: 'sender' as PersonId, text: longMessage, timestamp }
  })
  await tick()
  const root = target.querySelector<HTMLElement>('.root')
  if (root === null) throw new Error('Missing BasePreview root')
  return root
}

function child (root: HTMLElement, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`Missing ${selector}`)
  return element
}

beforeEach(() => {
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => previewWidth)
})

afterEach(() => {
  component?.$destroy()
  component = undefined
  document.body.replaceChildren()
  jest.restoreAllMocks()
})

it('applies wrapping and preserves the timestamp area in a narrow rendered preview', async () => {
  const root = await mountPreview(299)
  const text = child(root, '.textContent')
  const right = child(root, '.right')

  expect(root.textContent).toContain(longMessage)
  expect(root.textContent).toContain(String(timestamp))
  expect(root.classList.contains('compact')).toBe(true)
  expect(getComputedStyle(root).height).toBe('auto')
  expect(getComputedStyle(root).alignItems).toBe('flex-start')
  expect(getComputedStyle(child(root, '.left')).flexWrap).toBe('wrap')
  expect(getComputedStyle(text).whiteSpace).toBe('normal')
  expect(getComputedStyle(text).overflowWrap).toBe('anywhere')
  expect(getComputedStyle(right).flexShrink).toBe('0')
})

it('keeps the single-line layout in a wide rendered preview', async () => {
  const root = await mountPreview(300)
  const text = child(root, '.textContent')

  expect(root.textContent).toContain(longSenderName)
  expect(root.textContent).toContain(longMessage)
  expect(root.textContent).toContain(String(timestamp))
  expect(root.classList.contains('compact')).toBe(false)
  expect(getComputedStyle(root).height).toBe('2.375rem')
  expect(getComputedStyle(root).alignItems).toBe('center')
  expect(getComputedStyle(text).overflow).toBe('hidden')
  expect(getComputedStyle(text).maxHeight).toBe('1.25rem')
  expect(getComputedStyle(child(root, '.right')).flexShrink).toBe('')
})

it('clears the previous sender while the next account is loading', async () => {
  const root = await mountPreview(300)
  expect(root.textContent).toContain(longSenderName)

  component?.$set({ account: 'pending' as PersonId })
  await tick()

  expect(root.textContent).not.toContain(longSenderName)
  expect(root.textContent).toContain('System')
})
