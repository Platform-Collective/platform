/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { deepEqual } from 'fast-equals'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')
const ui = resolve(__dirname, '../../../../packages/ui/src')
function setupRuntime (): ReturnType<typeof componentRuntime> {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const mention = runtime.evaluate(
    '<script>export let object; export let title;</script><span>@{object.name ?? title}</span>',
    resolve(presentation, 'test-mention.svelte')
  )
  const doc = { _id: 'person-1', _class: 'person', name: 'Alex Example' }

  runtime.modules.set('@hcengineering/core', { clone: (value: unknown) => value })
  runtime.modules.set('@hcengineering/platform', { getResourceP: () => mention.default })
  runtime.modules.set('fast-equals', { deepEqual })
  for (const component of ['ErrorPresenter', 'Loading', 'AppLoading']) {
    runtime.modules.set(resolve(ui, `components/${component}.svelte`), empty)
  }
  for (const component of ['CodeBlockNode', 'MarkdownNode', 'ExternalGif', 'ImageNode', 'BlobImage']) {
    runtime.modules.set(resolve(presentation, `components/markup/${component}.svelte`), empty)
  }

  runtime.modules.set('@hcengineering/ui', {
    Component: runtime.load(resolve(ui, 'components/Component.svelte')).default,
    ErrorBoundary: runtime.load(resolve(ui, 'components/internal/ErrorBoundary.ts')).default,
    ErrorPresenter: empty.default
  })
  runtime.modules.set('@hcengineering/text', {
    MarkupMarkType: {},
    MarkupNodeType: { doc: 'doc', paragraph: 'paragraph', reference: 'reference', text: 'text' }
  })
  runtime.modules.set('@hcengineering/emoji', {})
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  runtime.modules.set('@hcengineering/view', { default: { ids: {}, component: { ObjectMention: 'object-mention' } } })
  runtime.modules.set('@hcengineering/contact', {
    default: { mention: { Here: 'here', Everyone: 'everyone' }, class: { Contact: 'contact' } }
  })
  runtime.modules.set(resolve(presentation, 'preview'), { getBlobRef: jest.fn() })
  runtime.modules.set(resolve(presentation, 'index'), {})
  runtime.modules.set(resolve(presentation, 'plugin'), {})
  runtime.modules.set(resolve(presentation, 'components/MessageBox.svelte'), empty)
  const hierarchy = { hasClass: () => true, findClass: () => ({}), isDerived: () => true }
  runtime.modules.set(resolve(presentation, 'utils'), {
    getClient: () => ({ getHierarchy: () => hierarchy }),
    createQuery: () => ({
      query: (_class: string, _query: unknown, onResult: (result: unknown[]) => void) => {
        void Promise.resolve().then(() => {
          onResult([doc])
        })
        return true
      },
      unsubscribe: () => {}
    })
  })
  return runtime
}

function mountMention (
  before: string,
  after: string
): {
  paragraph: HTMLElement
  flush: () => Promise<void>
  destroy: () => void
} {
  const runtime = setupRuntime()
  const Node = runtime.load(resolve(presentation, 'components/markup/Node.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const node = new Node({
    target,
    props: {
      node: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: before },
              { type: 'reference', attrs: { id: 'person-1', objectclass: 'person', label: 'Unresolved' } },
              { type: 'text', text: after }
            ]
          }
        ]
      }
    }
  })
  const paragraph = target.querySelector('p')
  if (paragraph === null) throw new Error('Mention wrapper did not render a paragraph')

  return {
    paragraph,
    flush: async () => {
      await Promise.resolve()
      await runtime.tick()
    },
    destroy: () => {
      node.$destroy()
      target.remove()
    }
  }
}

it.each([
  {
    name: 'before and after',
    before: 'Hello ',
    after: ' please review',
    expected: 'Hello @Alex Example please review'
  },
  {
    name: 'before punctuation',
    before: 'Hello ',
    after: ', please review',
    expected: 'Hello @Alex Example, please review'
  },
  { name: 'after only', before: '', after: ' please review', expected: '@Alex Example please review' }
])('preserves authored spacing $name', async ({ before, after, expected }) => {
  const view = mountMention(before, after)

  try {
    await view.flush()
    expect(view.paragraph.textContent).toBe(expected)
  } finally {
    view.destroy()
  }
})

it('preserves the shared component separator for ordinary inline content', () => {
  const runtime = setupRuntime()
  runtime.evaluate('<span>X</span>', resolve(presentation, 'test-label.svelte'))
  const Control = runtime.evaluate(
    `<script>
      import { Component } from '@hcengineering/ui'
      import X from './test-label.svelte'
    </script><p><Component is={X} />Y</p>`,
    resolve(presentation, 'test-control.svelte')
  ).default as ComponentConstructor
  const target = document.createElement('div')
  const view = new Control({ target })
  try {
    expect(target.textContent).toBe('X Y')
  } finally {
    view.$destroy()
  }
})
