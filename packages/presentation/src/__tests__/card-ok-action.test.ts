/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')

function mountCard (
  okAction: () => Promise<void> | void,
  clearActionError?: (status: { params: { message?: string } }) => boolean
): {
  close: jest.Mock
  submit: () => Promise<void>
  setCanSave: (canSave: boolean) => Promise<void>
  hasError: () => boolean
  destroy: () => void
  tick: () => Promise<void>
} {
  const runtime = componentRuntime()
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const status = runtime.evaluate('<div role="alert" />', resolve(presentation, 'test-status.svelte'))
  runtime.modules.set('@hcengineering/ui', {
    Button: stub.default,
    IconClose: {},
    IconBack: {},
    Label: stub.default,
    Scroller: stub.default,
    Status: status.default,
    deviceOptionsStore: {
      subscribe: (run: (value: unknown) => void) => {
        run({ isMobile: false })
        return () => {}
      }
    },
    resizeObserver: () => ({}),
    getFocusManager: () => undefined
  })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  runtime.modules.set('@hcengineering/platform', require('@hcengineering/platform'))
  runtime.modules.set(presentation, { default: { string: { Create: 'create' } } })
  runtime.modules.set(resolve(presentation, 'components/icons/Forward.svelte'), stub)
  const Card = runtime.load(resolve(presentation, 'components/Card.svelte')).default as ComponentConstructor
  const card = new Card({
    target: document.body,
    props: { label: 'card', okAction, canSave: true, clearActionError }
  })
  const close = jest.fn()
  card.$on('close', close)
  return {
    close,
    submit: async () => {
      document
        .querySelector('form')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
      await runtime.tick()
    },
    setCanSave: async (canSave) => {
      card.$set({ canSave })
      await runtime.tick()
    },
    hasError: () => document.querySelector('[role="alert"]') !== null,
    destroy: () => {
      card.$destroy()
    },
    tick: runtime.tick
  }
}

describe('Card ok action', () => {
  it('closes after the action succeeds', async () => {
    const okAction = jest.fn(async () => {})
    const card = mountCard(okAction)
    try {
      await card.submit()
      await card.tick()
      expect(card.close).toHaveBeenCalledTimes(1)
    } finally {
      card.destroy()
    }
  })

  it('stays open and can be submitted again when the action fails', async () => {
    const okAction = jest.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValue(undefined)
    const card = mountCard(okAction)
    try {
      await card.submit()
      await card.tick()
      expect(okAction).toHaveBeenCalledTimes(1)
      expect(card.close).not.toHaveBeenCalled()
      expect(card.hasError()).toBe(true)

      await card.submit()
      await card.tick()
      expect(okAction).toHaveBeenCalledTimes(2)
      expect(card.close).toHaveBeenCalledTimes(1)
    } finally {
      card.destroy()
    }
  })

  it('keeps an action error when saving becomes available again', async () => {
    const card = mountCard(async () => {
      throw new Error('Save failed')
    })
    try {
      await card.submit()
      expect(card.hasError()).toBe(true)

      await card.setCanSave(false)
      expect(card.hasError()).toBe(true)
      await card.setCanSave(true)

      expect(card.hasError()).toBe(true)
    } finally {
      card.destroy()
    }
  })

  it('clears a matching action error when saving becomes available again', async () => {
    const card = mountCard(
      async () => {
        throw new Error('Choose a replacement')
      },
      (status) => status.params.message === 'Choose a replacement'
    )
    try {
      await card.submit()
      expect(card.hasError()).toBe(true)

      await card.setCanSave(false)
      await card.setCanSave(true)

      expect(card.hasError()).toBe(false)
    } finally {
      card.destroy()
    }
  })
})
