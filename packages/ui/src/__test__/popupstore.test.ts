// SPDX-License-Identifier: EPL-2.0
import type { IntlString } from '@hcengineering/platform'
import { modalStore } from '../modals'
import { dockStore, popupstore, type CompAndProps } from '../popups'
import type { LabelAndProps } from '../types'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/platform', () => ({ getResource: jest.fn() }))
jest.mock('../tooltips', () => ({ dismissTriggerTooltip: jest.fn() }))

it('does not notify popup subscribers for tooltip-only changes', () => {
  const seen: CompAndProps[][] = []
  const docked: Array<CompAndProps | undefined> = []
  const stopPopups = popupstore.subscribe((value) => seen.push(value))
  const stopDock = dockStore.subscribe((value) => docked.push(value))
  try {
    expect(seen).toEqual([[]])

    const tooltip: LabelAndProps = { type: 'tooltip', label: 'Title' as IntlString }
    modalStore.update((modals) => {
      modals.push(tooltip)
      return modals
    })
    modalStore.update((modals) => modals.filter((modal) => modal !== tooltip))
    expect(seen).toHaveLength(1)

    const popup = { type: 'popup', id: 'one' } as unknown as CompAndProps
    modalStore.update((modals) => [...modals, popup])
    expect(seen.at(-1)).toEqual([popup])

    modalStore.update((modals) => {
      popup.dock = true
      return modals
    })
    expect(seen).toHaveLength(3)
    expect(docked.at(-1)).toBe(popup)

    modalStore.set([tooltip])
    expect(seen.at(-1)).toEqual([])
    expect(docked.at(-1)).toBeUndefined()
  } finally {
    stopPopups()
    stopDock()
    modalStore.set([])
  }
})
