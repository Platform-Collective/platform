/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { writable } from 'svelte/store'

import { warnBeforeUnload } from './unsaved'

function asksBeforeLeaving (): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  Object.defineProperty(event, 'returnValue', { value: true, writable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

it('unsubscribes cleanly and can warn again later', () => {
  const unsaved = writable(true)
  const stop = warnBeforeUnload(unsaved)
  expect(asksBeforeLeaving()).toBe(true)
  expect(stop).toEqual(expect.any(Function))

  stop()
  expect(asksBeforeLeaving()).toBe(false)
  unsaved.set(false)
  unsaved.set(true)
  expect(asksBeforeLeaving()).toBe(false)

  const stopAgain = warnBeforeUnload(unsaved)
  expect(asksBeforeLeaving()).toBe(true)
  stopAgain()
  expect(asksBeforeLeaving()).toBe(false)
})
