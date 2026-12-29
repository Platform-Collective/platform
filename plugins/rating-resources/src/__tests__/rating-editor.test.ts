/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import core, { setCurrentAccount, type Class, type Doc, type PersonId, type Ref } from '@hcengineering/core'
import { createQuery, getClient } from '@hcengineering/presentation'
import ratingPlugin, { ReactionKind, type DocReaction } from '@hcengineering/rating'
import { showPopup } from '@hcengineering/ui'
import { type SvelteComponent, tick } from 'svelte'
import RatingEditor from '../components/RatingEditor.svelte'

jest.mock('@hcengineering/emoji', () => ({
  __esModule: true,
  default: { component: { EmojiPopup: 'EmojiPopup' }, icon: { EmojiAdd: 'EmojiAdd' } }
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translateCB: jest.fn()
}))
jest.mock('@hcengineering/presentation', () => ({ createQuery: jest.fn(), getClient: jest.fn() }))
jest.mock('@hcengineering/ui', () => ({
  Button: jest.requireActual('./fixtures/ButtonStub.svelte').default,
  showPopup: jest.fn()
}))

const me = 'me' as PersonId
const meSecond = 'me-second' as PersonId
const other = 'other' as PersonId

const target = 'issue-1' as Ref<Doc>
const targetClass = 'test:class:Issue' as Ref<Class<Doc>>

const client = {
  findAll: jest.fn(),
  addCollection: jest.fn(async () => {}),
  update: jest.fn(async () => {}),
  remove: jest.fn(async () => {}),
  removeDoc: jest.fn(async () => {})
}

function reaction (data: Partial<DocReaction>): DocReaction {
  return {
    _id: 'reaction-1' as Ref<DocReaction>,
    _class: ratingPlugin.class.DocReaction,
    space: core.space.Workspace,
    attachedTo: target,
    attachedToClass: targetClass,
    collection: '_reactions',
    modifiedBy: me,
    modifiedOn: 0,
    reactionType: ReactionKind.Emoji,
    value: 0,
    emoji: '👍',
    ...data
  }
}

let component: SvelteComponent | undefined

function render (reactions: DocReaction[]): void {
  ;(createQuery as jest.Mock).mockReturnValue({
    query: (_class: unknown, _query: unknown, callback: (result: DocReaction[]) => void) => {
      callback(reactions)
    },
    unsubscribe: () => {}
  })
  component = new RatingEditor({ target: document.body, props: { _id: target, _class: targetClass } })
}

function element (selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector)
  if (found === null) throw new Error(`Missing ${selector}`)
  return found
}

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await tick()
}

describe('RatingEditor ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    setCurrentAccount({ fullSocialIds: [{ _id: me }, { _id: meSecond }] } as any)
    ;(getClient as jest.Mock).mockReturnValue(client)
  })

  afterEach(() => {
    component?.$destroy()
    component = undefined
    document.body.innerHTML = ''
  })

  it('shows and removes an own reaction which somebody else modified', async () => {
    const own = reaction({ createdBy: meSecond, modifiedBy: other })
    render([own])
    const shown = element('[data-emoji="👍"]')
    expect(shown.dataset.selected).toBe('true')
    expect(shown.dataset.authors).toBe(meSecond)
    shown.click()
    await flush()
    expect(client.removeDoc).toHaveBeenCalledWith(own._class, own.space, own._id)
    expect(client.addCollection).not.toHaveBeenCalled()
  })

  it('adds a reaction when the existing one was only modified by the person', async () => {
    render([reaction({ createdBy: other, modifiedBy: me })])
    const shown = element('[data-emoji="👍"]')
    expect(shown.dataset.selected).toBe('false')
    shown.click()
    await flush()
    expect(client.removeDoc).not.toHaveBeenCalled()
    expect(client.addCollection).toHaveBeenCalledTimes(1)
  })

  it('uses the modifier of a reaction without an author', () => {
    render([reaction({ modifiedBy: me })])
    expect(element('[data-emoji="👍"]').dataset.selected).toBe('true')
  })

  it('switches an own star which somebody else modified', async () => {
    const own = reaction({ reactionType: ReactionKind.Star, value: 1, createdBy: me, modifiedBy: other })
    render([own])
    const star = element('[data-icon]')
    expect(star.dataset.icon).toBe(ratingPlugin.icon.StarYellow)
    star.click()
    await flush()
    expect(client.update).toHaveBeenCalledWith(own, { value: 0 })
    expect(client.addCollection).not.toHaveBeenCalled()
  })

  it('removes an own emoji which is picked again', async () => {
    const own = reaction({ createdBy: me, modifiedBy: other })
    render([own])
    element('[data-emoji=""]').click()
    const onPick = (showPopup as jest.Mock).mock.calls[0][3]
    await onPick({ text: '👍' })
    expect(client.remove).toHaveBeenCalledWith(own)
    expect(client.addCollection).not.toHaveBeenCalled()
  })
})
