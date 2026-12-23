/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')

it('only shows the denial after an empty mention lookup result', async () => {
  const runtime = componentRuntime()
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const showPopup = jest.fn()
  const pending: Array<(result: unknown[]) => void> = []
  const hierarchy = { hasClass: () => true, findClass: () => ({}), isDerived: () => false }

  runtime.modules.set('@hcengineering/core', {})
  runtime.modules.set('@hcengineering/platform', {})
  runtime.modules.set('@hcengineering/ui', {
    Icon: stub.default,
    Label: stub.default,
    showPopup
  })
  runtime.modules.set('@hcengineering/view', { default: { ids: {}, component: {} } })
  runtime.modules.set('@hcengineering/contact', {
    default: { mention: { Here: 'here', Everyone: 'everyone' }, class: { Contact: 'contact' } }
  })
  runtime.modules.set(resolve(presentation, 'index'), { IconWithEmoji: stub.default })
  runtime.modules.set(resolve(presentation, 'plugin'), {
    default: { string: { UnableToFollowMention: 'unable', AccessDenied: 'denied' } }
  })
  runtime.modules.set(resolve(presentation, 'utils'), {
    getClient: () => ({ getHierarchy: () => hierarchy }),
    createQuery: () => ({
      query: (_class: string, _query: unknown, onResult: (result: unknown[]) => void) => {
        pending.push(onResult)
        return true
      },
      unsubscribe: () => {}
    })
  })
  runtime.modules.set(resolve(presentation, 'components/MessageBox.svelte'), stub)
  const ObjectNode = runtime.load(resolve(presentation, 'components/markup/ObjectNode.svelte'))
    .default as ComponentConstructor
  const node = new ObjectNode({ target: document.body, props: { _class: 'issue', _id: 'a', title: 'Issue' } })

  try {
    await runtime.tick()
    expect(document.querySelector('.antiMention')).not.toBeNull()
    document.querySelector<HTMLElement>('.antiMention')?.click()
    expect(showPopup).not.toHaveBeenCalled()

    node.$set({ _id: 'b' })
    await runtime.tick()
    expect(pending).toHaveLength(2)
    pending[0]([])
    await runtime.tick()
    document.querySelector<HTMLElement>('.antiMention')?.click()
    expect(showPopup).not.toHaveBeenCalled()

    pending[1]([])
    await runtime.tick()
    expect(document.querySelector('.antiMention')?.classList.contains('broken')).toBe(true)
    document.querySelector<HTMLElement>('.antiMention')?.click()
    expect(showPopup).toHaveBeenCalledTimes(1)
  } finally {
    node.$destroy()
  }
})
