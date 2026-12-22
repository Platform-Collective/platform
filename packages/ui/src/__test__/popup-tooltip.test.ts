// SPDX-License-Identifier: EPL-2.0
import { getEmbeddedLabel } from '@hcengineering/platform'
import { get } from 'svelte/store'
import { modalStore } from '../modals'
import { popupstore, showPopup, updatePopup } from '../popups'
import { closeTooltip, showTooltip, tooltip, tooltipstore } from '../tooltips'
import type { AnyComponent } from '../types'

const component = (() => {}) as unknown as AnyComponent

describe('popup trigger tooltips', () => {
  const trigger = document.createElement('button')
  const label = getEmbeddedLabel('Filter options')

  afterEach(() => {
    closeTooltip()
    trigger.remove()
    jest.useRealTimers()
  })

  it('dismisses the hover tooltip of the button that opens the popup', () => {
    showTooltip(label, trigger)
    expect(get(tooltipstore).element).toBe(trigger)

    const popup = showPopup(component, {}, trigger)
    try {
      expect(get(tooltipstore).element).toBeUndefined()
    } finally {
      popup.close()
    }
  })

  it('keeps an underlying submenu when opening an ordinary tooltip trigger', () => {
    const parent = document.createElement('button')
    showTooltip(label, parent, undefined, component, undefined, undefined, undefined, 'submenu')
    showTooltip(label, trigger)
    const popup = showPopup(component, {}, trigger)
    try {
      expect(get(tooltipstore)).toMatchObject({ element: parent, kind: 'submenu' })
    } finally {
      popup.close()
    }
  })

  it('updates the popup by ID with a tooltip before it in the modal store', () => {
    showTooltip(label, trigger)
    const popup = showPopup(component, {}, 'center')
    try {
      expect(get(modalStore).map(({ type }) => type)).toEqual(['tooltip', 'popup'])
      const [entry] = get(popupstore)
      const update = jest.fn()
      entry.update = update

      updatePopup(popup.id, { props: { value: 'updated' } })

      expect(update).toHaveBeenCalledWith({ value: 'updated' })
      expect(get(tooltipstore).element).toBe(trigger)
    } finally {
      popup.close()
    }
  })

  it('does not show a delayed tooltip after opening its popup', () => {
    jest.useFakeTimers()
    const action = tooltip(trigger, { label, timeout: 250 })
    trigger.dispatchEvent(new MouseEvent('mousemove'))
    const popup = showPopup(component, {}, trigger)
    try {
      jest.runOnlyPendingTimers()
      expect(get(tooltipstore).element).toBeUndefined()
    } finally {
      action.destroy()
      popup.close()
    }
  })

  it('keeps an unrelated tooltip when opening a position-aligned popup', () => {
    document.body.append(trigger)
    showTooltip(label, trigger)
    const popup = showPopup(component, {}, 'center')
    try {
      expect(get(tooltipstore).element).toBe(trigger)
    } finally {
      popup.close()
    }
  })
})
