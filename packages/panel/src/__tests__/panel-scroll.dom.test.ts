// SPDX-License-Identifier: EPL-2.0

import { type Class, type Doc, type PersonId, type Ref, type Space } from '@hcengineering/core'
import { tick, type SvelteComponent } from 'svelte'
import { readable } from 'svelte/store'

import type * as PanelModule from '../components/Panel.svelte'

const PAGE = '/workbench/workspace/tracker/WS-7'
// The address of a linked comment. The activity scrolls to the message, the panel does not position it.
const LINKED_PAGE = `${PAGE}?message=comment-15`
const OTHER_PAGE = '/workbench/workspace/tracker/WS-8'

const OBJECT = {
  _id: 'issue' as Ref<Doc>,
  _class: 'tracker:class:Issue' as Ref<Class<Doc>>,
  space: 'workspace' as Ref<Space>,
  modifiedOn: 0,
  modifiedBy: 'person' as PersonId
}

function mockShouldScrollToActivity (): boolean {
  return new URL(window.location.href).searchParams.has('message')
}

jest.mock(
  '@hcengineering/core',
  () => ({
    AccountRole: { DocGuest: 'DocGuest' },
    getCurrentAccount: () => ({ role: 'User' })
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/activity',
  () => ({
    __esModule: true,
    default: {
      component: { Activity: jest.requireActual('./mocks/ActivityMock.svelte').default },
      function: { ShouldScrollToActivity: 'should-scroll-to-activity' }
    }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/platform',
  () => ({
    getResource: async () => mockShouldScrollToActivity
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/presence',
  () => ({
    __esModule: true,
    default: { component: { Presence: jest.requireActual('./mocks/EmptyMock.svelte').default } }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => ({
    Component: jest.requireActual('./mocks/ComponentMock.svelte').default,
    Panel: jest.requireActual('./mocks/PanelMock.svelte').default,
    Scroller: jest.requireActual('./mocks/ScrollerMock.svelte').default,
    deviceOptionsStore: readable({ isMobile: false }),
    printModeStore: readable(false),
    resizeObserver: () => {}
  }),
  { virtual: true }
)

let Panel: (typeof PanelModule)['default']
let panel: SvelteComponent | undefined
let target: HTMLElement | undefined
let updates = 0

beforeAll(() => {
  Panel = jest.requireActual<typeof PanelModule>('../components/Panel.svelte').default
})

beforeEach(() => {
  window.history.replaceState(null, '', PAGE)
})

afterEach(() => {
  panel?.$destroy()
  panel = undefined
  target?.remove()
  target = undefined
})

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick()
    await Promise.resolve()
  }
}

async function wait (ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

// Gives the panel time to position its content: it waits for the height of the content to settle.
async function waitFor (content: HTMLElement, expected: number): Promise<void> {
  for (let i = 0; i < 300 && content.scrollTop !== expected; i++) {
    await wait(10)
  }
}

function openPanel (): HTMLElement {
  target = document.body.appendChild(document.createElement('div'))
  panel = new Panel({ target, props: { object: OBJECT, withoutActivity: false } })
  const content = target.querySelector<HTMLElement>('.scrollerMock')
  if (content === null) throw new Error('The panel has no scroll container')
  return content
}

function scrollTo (content: HTMLElement, top: number): void {
  content.scrollTop = top
  content.dispatchEvent(new Event('scroll'))
}

// Any update of the panel makes it position its content for the current address. In the application the
// panel reports its size right after it opened, which is such an update.
async function update (): Promise<void> {
  updates += 1
  panel?.$set({ panelWidth: updates })
  await settle()
}

// Positions the content for the current address after an update of the panel.
async function position (content: HTMLElement, expected: number): Promise<void> {
  await update()
  await waitFor(content, expected)
  expect(content.scrollTop).toBe(expected)
}

describe('the scroll position of a panel with an activity feed', () => {
  it('starts at the top when a page opens without a message target', async () => {
    const content = openPanel()
    content.scrollTop = 300

    await position(content, 0)
  })

  it('keeps the reading position when the panel updates after the highlight left the address', async () => {
    window.history.replaceState(null, '', LINKED_PAGE)
    const content = openPanel()
    await update()
    scrollTo(content, 480)

    // The highlight removes its target from the address while the message is still being read.
    window.history.replaceState(null, '', PAGE)
    await update()
    await wait(1200)

    expect(content.scrollTop).toBe(480)
  })

  it('returns to the reading position of a linked message after visiting another page', async () => {
    window.history.replaceState(null, '', LINKED_PAGE)
    const content = openPanel()
    await update()
    scrollTo(content, 480)

    window.history.replaceState(null, '', OTHER_PAGE)
    await position(content, 0)

    window.history.replaceState(null, '', PAGE)
    await position(content, 480)
  })

  it('returns to the saved position of a page after visiting another page', async () => {
    const content = openPanel()
    content.scrollTop = 300
    await position(content, 0)
    scrollTo(content, 480)

    window.history.replaceState(null, '', OTHER_PAGE)
    await position(content, 0)

    window.history.replaceState(null, '', PAGE)
    await position(content, 480)
  })
})
