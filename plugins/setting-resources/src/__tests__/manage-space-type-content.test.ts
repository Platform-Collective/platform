/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { deviceOptionsStore } from '@hcengineering/ui'
import { get } from 'svelte/store'
import type * as SvelteStore from 'svelte/store'
import ManageSpaceTypeContent from '../components/spaceTypes/ManageSpaceTypeContent.svelte'

jest.mock('@hcengineering/core', () => ({
  default: { class: { Class: 'class', SpaceType: 'type', SpaceTypeDescriptor: 'descriptor' } },
  isOwnerOrMaintainer: () => false
}))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({ query: jest.fn() }),
  getClient: () => ({ getHierarchy: () => ({}) })
}))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual<typeof SvelteStore>('svelte/store')
  return {
    deviceOptionsStore: writable({ navigator: { visible: false } }),
    resizeObserver: jest.fn(),
    resolvedLocationStore: writable({ path: ['workbench', 'workspace', 'settings', 'types'] })
  }
})
jest.mock('@hcengineering/platform', () => ({ getResource: jest.fn() }))
jest.mock('@hcengineering/setting', () => ({}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('../store', () => ({ clearSettingsStore: jest.fn() }))
jest.mock('../components/spaceTypes/editor/SpaceTypeEditor.svelte', () => ({}))

it('keeps the navigator closed when the settings view is destroyed', () => {
  jest.useFakeTimers()
  const view = new ManageSpaceTypeContent({ target: document.createElement('div') })
  view.$destroy()

  try {
    jest.advanceTimersByTime(500)
    expect(get(deviceOptionsStore).navigator.visible).toBe(false)
  } finally {
    jest.useRealTimers()
  }
})
