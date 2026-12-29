/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')
const ui = resolve(presentation, '../node_modules/@hcengineering/ui/src')

function mountCard (okAction: () => Promise<void> | void): {
  close: jest.Mock
  submit: () => Promise<void>
  destroy: () => void
  tick: () => Promise<void>
} {
  const runtime = componentRuntime()
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  runtime.modules.set('@hcengineering/ui', {
    Button: stub.default,
    IconClose: {},
    IconBack: {},
    Label: stub.default,
    Scroller: stub.default,
    Status: stub.default,
    get onEditorSubmit () {
      return runtime.load(resolve(ui, 'multiline-input.ts')).onEditorSubmit
    },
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
  const card = new Card({ target: document.body, props: { label: 'card', okAction, canSave: true } })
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

      await card.submit()
      await card.tick()
      expect(okAction).toHaveBeenCalledTimes(2)
      expect(card.close).toHaveBeenCalledTimes(1)
    } finally {
      card.destroy()
    }
  })
})
