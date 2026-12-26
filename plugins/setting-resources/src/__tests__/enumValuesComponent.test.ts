/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { DocumentUpdate, Enum, Ref } from '@hcengineering/core'
import { getClient, updateDocWithError } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import { tick } from 'svelte'
import EnumValues from '../components/EnumValues.svelte'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { Save: 'Save', Match: 'Match' } },
  getClient: jest.fn(),
  updateDocWithError: jest.fn()
}))
jest.mock('@hcengineering/ui', () => {
  const button = jest.requireActual('./fixtures/EnumTestButton.svelte').default
  const stub = jest.requireActual('./fixtures/SettingsUiStub.svelte').default
  return {
    ButtonIcon: button,
    ModernButton: button,
    ModernEditbox: jest.requireActual('./fixtures/EnumTestInput.svelte').default,
    ModernPopup: stub,
    Label: stub,
    IconAdd: stub,
    IconAttachment: stub,
    IconDelete: stub,
    IconMoreV: stub,
    IconMoreV2: stub,
    showPopup: jest.fn(),
    eventToHTMLElement: () => undefined
  }
})

function createEnum (enumValues: string[]): Enum {
  return {
    _id: 'test-enum' as Ref<Enum>,
    _class: 'core:class:Enum' as Enum['_class'],
    space: 'core:space:Model' as Enum['space'],
    modifiedOn: 0,
    modifiedBy: 'core:account:System' as Enum['modifiedBy'],
    name: 'Test enum',
    enumValues
  }
}

function mountEnum (options: string[]): { component: EnumValues, value: Enum } {
  const value = createEnum(options)
  jest.mocked(getClient).mockReturnValue({
    getModel: () => ({ findObject: () => value, findAllSync: () => [] }),
    getHierarchy: () => ({ isDerived: () => false })
  } as unknown as ReturnType<typeof getClient>)
  return { component: new EnumValues({ target: document.body, props: { value } }), value }
}

function optionRow (): Element {
  const row = document.querySelector('.hulyTableAttr-content__row')
  if (row === null) throw new Error('Missing enum option row')
  return row
}

function openFirstMenu (): NonNullable<Parameters<typeof showPopup>[3]> {
  const menu = optionRow().querySelector<HTMLButtonElement>('button[aria-label="Options"]')
  if (menu === null) throw new Error('Missing option menu button')
  menu.click()
  const onClose = jest.mocked(showPopup).mock.lastCall?.[3]
  if (onClose === undefined) throw new Error('Missing menu close callback')
  return onClose
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

describe('rendered enum option removal', () => {
  const update = jest.mocked(updateDocWithError<Enum>)

  beforeEach(() => {
    update.mockReset()
    jest.mocked(showPopup).mockClear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('removes the selected option when a reorder arrives with its menu open', async () => {
    const { component, value } = mountEnum(['a', 'b'])
    update.mockResolvedValue({})
    try {
      const closeMenu = openFirstMenu()
      component.$set({ value: { ...value, enumValues: ['b', 'a'] } })
      await settle()
      expect(optionRow().querySelector('input')?.value).toBe('b')
      await closeMenu('delete')
      await settle()
      expect(update).toHaveBeenCalledTimes(1)
      const changes: DocumentUpdate<Enum> = { $pull: { enumValues: 'a' } }
      expect(update).toHaveBeenCalledWith(expect.anything(), expect.anything(), changes)
    } finally {
      component.$destroy()
    }
  })

  it('leaves the remaining options alone if the selected option is already gone', async () => {
    const { component, value } = mountEnum(['a', 'b'])
    update.mockResolvedValue({})
    try {
      const closeMenu = openFirstMenu()
      component.$set({ value: { ...value, enumValues: ['b'] } })
      await settle()
      expect(optionRow().querySelector('input')?.value).toBe('b')
      await closeMenu('delete')
      await settle()
      expect(update).not.toHaveBeenCalled()
    } finally {
      component.$destroy()
    }
  })

  it('retries a failed removal through Enter with the original $pull', async () => {
    const { component } = mountEnum(['a', 'b'])
    try {
      update.mockRejectedValueOnce(new Error('Write failed')).mockResolvedValueOnce({})
      await openFirstMenu()('delete')
      await settle()
      expect(update).toHaveBeenCalledTimes(1)
      expect(update).toHaveBeenNthCalledWith(1, expect.anything(), expect.anything(), { $pull: { enumValues: 'a' } })

      const input = optionRow().querySelector('input')
      if (input === null) throw new Error('Missing inline option input')
      input.focus()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await settle()

      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenNthCalledWith(2, expect.anything(), expect.anything(), { $pull: { enumValues: 'a' } })
    } finally {
      component.$destroy()
    }
  })

  it('keeps Save reachable after the final option fails and retries that $pull', async () => {
    const { component } = mountEnum(['only'])
    try {
      update.mockRejectedValueOnce(new Error('Write failed')).mockResolvedValueOnce({})
      await openFirstMenu()('delete')
      await settle()
      expect(update).toHaveBeenCalledTimes(1)

      const save = document.querySelector<HTMLButtonElement>('button[aria-label="Save"]')
      expect(save).not.toBeNull()
      save?.click()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenNthCalledWith(2, expect.anything(), expect.anything(), { $pull: { enumValues: 'only' } })
      expect(document.querySelector('button[aria-label="Save"]')).toBeNull()
    } finally {
      component.$destroy()
    }
  })
})
