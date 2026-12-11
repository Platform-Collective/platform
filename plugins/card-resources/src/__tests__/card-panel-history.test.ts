// SPDX-License-Identifier: EPL-2.0

import { getCardListLocation, getPanelLocation, PanelHistory } from '../card-panel-history'

describe('getPanelLocation', () => {
  it('gets the opened card type from a card panel fragment', () => {
    const panel = getPanelLocation(
      'card%3Acomponent%3AEditCard%7Ccard-b%7Ccard%3Aclass%3ATypeB%7Ccontent',
      'card:component:EditCard'
    )

    expect(panel).toEqual({
      fragment: 'card%3Acomponent%3AEditCard%7Ccard-b%7Ccard%3Aclass%3ATypeB%7Ccontent',
      _id: 'card-b',
      _class: 'card:class:TypeB'
    })
  })

  it('ignores panels that do not display cards', () => {
    const panel = getPanelLocation('view%3Acomponent%3AEditDoc%7Cdoc%7Cview%3Aclass%3ADoc', 'card:component:EditCard')

    expect(panel).toBeUndefined()
  })
})

describe('getCardListLocation', () => {
  it('keeps the list type while a card panel of another type is open', () => {
    const fragment = 'card%3Acomponent%3AEditCard%7Ccard-b%7Ccard%3Aclass%3ATypeB%7Ccontent'
    const panel = getPanelLocation(fragment, 'card:component:EditCard')
    const list = getCardListLocation(['workbench', 'ws', 'card', 'space-1', 'card:class:TypeA'])

    expect(panel?._class).toBe('card:class:TypeB')
    expect(list).toEqual({ space: 'space-1', _class: 'card:class:TypeA' })
  })

  it('has no list type or space for the type overview', () => {
    expect(getCardListLocation(['workbench', 'ws', 'card', 'type'])).toEqual({ space: undefined, _class: undefined })
  })
})

describe('PanelHistory', () => {
  it('returns to the prior card panel in opening order', () => {
    const history = new PanelHistory()
    history.update('card-a')
    history.update('card-b')
    history.update('card-c')

    expect(history.back()).toBe('card-b')
    expect(history.back()).toBe('card-a')
    expect(history.back()).toBeUndefined()
  })

  it('does not reopen a later card after browser back', () => {
    const history = new PanelHistory()
    history.update('card-a')
    history.update('card-b')
    history.update('card-a')

    expect(history.back()).toBeUndefined()
  })

  it('shortens the history when a link returns to an earlier card', () => {
    const history = new PanelHistory()
    history.update('card-a')
    history.update('card-b')
    history.update('card-c')
    history.update('card-b')

    expect(history.back()).toBe('card-a')
    expect(history.back()).toBeUndefined()
  })

  it('keeps the open card when there is nothing to go back to', () => {
    const history = new PanelHistory()
    history.update('card-a')
    expect(history.back()).toBeUndefined()
    history.update('card-b')
    expect(history.back()).toBe('card-a')
  })

  it('returns to the first card after going back once too often', () => {
    const history = new PanelHistory()
    history.update('card-a')
    history.update('card-b')
    history.update('card-c')
    expect(history.back()).toBe('card-b')
    history.update('card-b')
    expect(history.back()).toBe('card-a')
    history.update('card-a')
    expect(history.back()).toBeUndefined()
    history.update('card-d')
    expect(history.back()).toBe('card-a')
  })

  it('clears the stack after leaving a card panel', () => {
    const history = new PanelHistory()
    history.update('card-a')
    history.update('card-b')
    history.update(undefined)

    expect(history.back()).toBeUndefined()
  })
})
