/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import type { Writable } from 'svelte/store'
import type * as SvelteStore from 'svelte/store'
import { closeOverlay, openOverlay, overlayStore, overlaySourceStore } from '@hcengineering/ui'
import { createNavigatorState } from '../navigation'

// The package jest config maps `svelte/store` to a static stand-in without reactive `derived`.
// These tests need the real stores, so the mocks below load the library file directly.
jest.mock('svelte/store', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path') as typeof import('path')
  return jest.requireActual<typeof SvelteStore>(
    path.join(path.dirname(require.resolve('svelte/package.json')), 'src/runtime/store/index.js')
  )
})

jest.mock('@hcengineering/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path') as typeof import('path')
  const { writable } = jest.requireActual<typeof SvelteStore>(
    path.join(path.dirname(require.resolve('svelte/package.json')), 'src/runtime/store/index.js')
  )
  const overlayStore = writable<string | undefined>(undefined)
  const overlaySourceStore = writable<object | undefined>(undefined)
  return {
    overlayStore,
    overlaySourceStore,
    openOverlay: jest.fn(
      async (kind: string, _trigger: HTMLElement | null, _guard?: () => Promise<boolean>, owner?: object) => {
        overlaySourceStore.set(owner)
        overlayStore.set(kind)
      }
    ),
    closeOverlay: jest.fn(async () => {
      overlayStore.set(undefined)
      overlaySourceStore.set(undefined)
      return true
    })
  }
})

beforeEach(() => {
  ;(overlayStore as Writable<string | undefined>).set(undefined)
  ;(overlaySourceStore as Writable<object | undefined>).set(undefined)
  jest.clearAllMocks()
  jest
    .mocked(closeOverlay)
    .mockReset()
    .mockImplementation(async () => {
      ;(overlayStore as Writable<string | undefined>).set(undefined)
      ;(overlaySourceStore as Writable<object | undefined>).set(undefined)
      return true
    })
})

it('starts a compact deep link closed regardless of the desktop preference', () => {
  const state = createNavigatorState('navigator', true, true, jest.fn())
  expect(get(state.visible)).toBe(false)
})

it('transfers ownership between mounted navigators of the same kind', async () => {
  const first = createNavigatorState('component-navigator', true, true, jest.fn())
  const second = createNavigatorState('component-navigator', true, true, jest.fn())
  await first.toggle(null)
  expect(get(first.visible)).toBe(true)
  expect(get(second.visible)).toBe(false)
  await second.toggle(null)
  expect(get(first.visible)).toBe(false)
  expect(get(second.visible)).toBe(true)
  await first.setAvailable(false)
  expect(get(second.visible)).toBe(true)
  await second.toggle(null)
  expect(get(second.visible)).toBe(false)
})

it('keeps other desktop navigators inline when a child vetoes leaving compact mode', async () => {
  const active = createNavigatorState('component-navigator', true, true, jest.fn())
  const background = createNavigatorState('component-navigator', true, false, jest.fn())
  await active.toggle(null)
  jest.mocked(closeOverlay).mockImplementationOnce(async () => false)
  await active.setLayout(false, false)
  expect(get(active.overlay)).toBe(true)
  expect(get(background.visible)).toBe(true)
  expect(get(background.overlay)).toBe(false)
})

it.each([true, false])('ignores toggles without a model in compact mode %s', async (compact) => {
  const persist = jest.fn()
  const state = createNavigatorState('navigator', true, compact, persist)
  await state.setAvailable(false)
  await state.toggle(null)
  expect(get(state.visible)).toBe(false)
  expect(openOverlay).not.toHaveBeenCalled()
  expect(persist).not.toHaveBeenCalled()
  await state.setLayout(!compact, true)
  await state.toggle(null)
  expect(get(state.visible)).toBe(false)
  expect(openOverlay).not.toHaveBeenCalled()
  await state.setAvailable(true)
  await state.setLayout(false, false)
  expect(get(state.visible)).toBe(true)
  expect(persist).not.toHaveBeenCalled()
})

it('closes owned children and the navigator when its model disappears', async () => {
  const persist = jest.fn()
  const state = createNavigatorState('navigator', true, true, persist)
  await state.toggle(null)
  jest.mocked(closeOverlay).mockImplementationOnce(async () => true)
  await state.setAvailable(false)
  expect(closeOverlay).toHaveBeenCalledTimes(2)
  expect(get(overlayStore)).toBeUndefined()
  expect(get(state.visible)).toBe(false)
  await state.setAvailable(true)
  expect(get(state.visible)).toBe(false)
  await openOverlay('widget', null)
  await state.setAvailable(false)
  expect(get(overlayStore)).toBe('widget')
  expect(persist).not.toHaveBeenCalled()
})

it('opens only the requested navigator and preserves desktop preferences', async () => {
  const persist = jest.fn()
  const main = createNavigatorState('navigator', true, true, persist)
  const component = createNavigatorState('component-navigator', true, true, persist)
  const trigger = document.createElement('button')
  await main.toggle(trigger)
  expect(openOverlay).toHaveBeenCalledWith('navigator', trigger, undefined, expect.any(Object))
  expect(get(main.visible)).toBe(true)
  expect(get(component.visible)).toBe(false)
  await component.toggle(trigger)
  expect(get(main.visible)).toBe(false)
  expect(get(component.visible)).toBe(true)
  await openOverlay('widget', trigger)
  expect(get(main.visible)).toBe(false)
  expect(get(component.visible)).toBe(false)
  expect(persist).not.toHaveBeenCalled()
})

it('restores desktop visibility across compact and floating layouts', async () => {
  const persist = jest.fn()
  const state = createNavigatorState('navigator', true, true, persist)
  await state.toggle(null)
  await state.setLayout(false, false)
  expect(closeOverlay).toHaveBeenCalledTimes(1)
  expect(get(state.visible)).toBe(true)
  await state.toggle(null)
  expect(persist).toHaveBeenLastCalledWith(false)
  await state.setLayout(true, true)
  expect(get(state.visible)).toBe(false)
  await state.setLayout(false, false)
  expect(get(state.visible)).toBe(false)
  await state.setLayout(false, true)
  await state.toggle(null)
  expect(get(state.visible)).toBe(true)
  state.hide()
  expect(get(state.visible)).toBe(false)
  await state.setLayout(false, false)
  expect(get(state.visible)).toBe(false)
  expect(persist).toHaveBeenCalledTimes(1)
})

it('does not close a different overlay when leaving compact mode', async () => {
  const state = createNavigatorState('navigator', false, true, jest.fn())
  await openOverlay('properties', null)
  await state.setLayout(false, false)
  expect(closeOverlay).not.toHaveBeenCalled()
  expect(get(overlayStore)).toBe('properties')
})

it('keeps a guarded overlay visible across a layout change without changing preferences', async () => {
  const persist = jest.fn()
  const state = createNavigatorState('navigator', false, true, persist)
  await state.toggle(null)
  jest.mocked(closeOverlay).mockImplementationOnce(async () => false)
  await state.setLayout(false, false)
  expect(get(state.visible)).toBe(true)
  expect(persist).not.toHaveBeenCalled()
  await state.toggle(null)
  expect(get(state.visible)).toBe(false)
  expect(persist).not.toHaveBeenCalled()
})
