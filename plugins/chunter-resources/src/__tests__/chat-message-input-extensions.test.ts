/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference types="node" />

import { readFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { compile } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface Component {
  $destroy: () => void
}
type Constructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => Component
interface Fixture {
  send: () => void
  cleanup: () => void
  errors: jest.Mock
  observer: jest.Mock
  registerObserver: () => void
}

function mount (
  result: boolean,
  failAnalytics = false,
  rejectObserver = false,
  editing = false,
  realExtension = false
): Fixture {
  const cache = new Map<string, { exports: Record<string, unknown> }>()
  const svelteRoot = dirname(require.resolve('svelte/package.json'))
  const options = { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
  const errors = jest.fn()
  const observer = jest.fn()
  const object = { _id: 'object', _class: 'issue', space: 'space' }
  const plugin = {
    class: { ChatMessage: 'message', ThreadMessage: 'thread' },
    extensions: { ChatMessageInput: 'input' }
  }
  const client = {
    findAll: async () => [{ component: registered, props: {} }],
    getHierarchy: () => ({ isDerived: () => false }),
    apply: () => ({ addCollection: async () => {}, commit: async () => ({ result, time: 0, serverTime: 0 }) }),
    update: async () => {}
  }
  let register: ((handler: (event: unknown) => void | Promise<void>) => () => void) | undefined
  const dependencies: Record<string, unknown> = {
    '@hcengineering/activity': { default: { class: { ActivityMessage: 'activity' } } },
    '@hcengineering/analytics': { Analytics: { handleError: errors, handleEvent: jest.fn() } },
    '@hcengineering/attachment': { default: { class: { Attachment: 'attachment' } } },
    '@hcengineering/chunter': { default: plugin, ChunterEvents: { MessageCreated: 'created' } },
    '@hcengineering/core': { generateId: () => 'new-message', getCurrentAccount: () => ({ primarySocialId: 'me' }) },
    '@hcengineering/gif': { isGifAllowedForClass: () => false },
    '@hcengineering/text': { EmptyMarkup: '', isEmptyMarkup: (value: string) => value === '' },
    '@hcengineering/view-resources': {
      getObjectId: async () => {
        if (failAnalytics) throw new Error('analytics')
        return 'id'
      }
    },
    '@hcengineering/workbench-resources': { isElementFromSidebar: () => false },
    '@hcengineering/ui': {
      ThrottledCaller: class {
        call (): void {}
      }
    },
    '@hcengineering/activity-resources': {
      getSpace: () => 'space',
      editingMessageStore: { subscribe: () => () => {} }
    },
    '@hcengineering/presence-resources': { clearTyping: async () => {}, setTyping: async () => {} },
    '../../utils': { getChannelSpace: () => 'space' },
    '../../quote-action': { registerQuoteInput: () => () => {} },
    '../../gif-action': { gifEmojiAction: undefined },
    './draftSync': { keepsUnsentDraft: () => false, renewSharedDraft: jest.fn() },
    '../../chat-message-utils': { getChatMessageEditData: () => ({}) },
    '../ChannelTypingInfo.svelte': {}
  }
  function load (filename: string): Record<string, unknown> {
    const existing = cache.get(filename)
    if (existing !== undefined) return existing.exports
    const mod: { exports: Record<string, unknown> } = { exports: {} }
    cache.set(filename, mod)
    const source = readFileSync(filename, 'utf8')
    return evaluate(source, mod, (id) => {
      if (id === 'svelte' || id.startsWith('svelte/')) {
        return load(resolve(svelteRoot, 'src/runtime', id === 'svelte' ? 'index.js' : `${id.slice(7)}/index.js`))
      }
      if (id.startsWith('.')) return load(resolve(dirname(filename), id))
      return require(id)
    })
  }
  function evaluate (
    source: string,
    mod: { exports: Record<string, unknown> },
    localRequire: (id: string) => unknown
  ): Record<string, unknown> {
    const code = transpileModule(source, { compilerOptions: options }).outputText
    // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
    new Function('require', 'module', 'exports', code)(localRequire, mod, mod.exports)
    return mod.exports
  }
  function component (source: string, filename: string): Constructor {
    const javascript = source.replace(/<script lang="ts">([\s\S]*?)<\/script>/, (_, script: string) => {
      const output = transpileModule(script, {
        compilerOptions: { ...options, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
      })
      return `<script>${output.outputText}</script>`
    })
    const compiled = compile(javascript, { filename, generate: 'dom', css: 'external' }).js.code
    const mod: { exports: Record<string, unknown> } = { exports: {} }
    const exports = evaluate(compiled, mod, (id) => {
      if (id.endsWith('/disclose-version')) return {}
      if (id === 'svelte' || id.startsWith('svelte/')) {
        return load(resolve(svelteRoot, 'src/runtime', id === 'svelte' ? 'index.js' : `${id.slice(7)}/index.js`))
      }
      if (id === 'fixture') {
        return {
          registerExtension: (props: { onMessageCreated: typeof register }) => {
            register = props.onMessageCreated
          }
        }
      }
      if (filename.endsWith('/ComponentExtensions.svelte')) {
        if (id === '@hcengineering/ui') return { Component: dynamic }
        if (id === '@hcengineering/core') return { getCurrentAccount: () => ({}), hasAccountRole: () => true }
        if (id === '../../plugin') return { default: { class: { ComponentPointExtension: 'extension' } } }
        if (id === '../../utils') return { getClient: () => client }
      }
      if (id === '@hcengineering/attachment-resources') return { AttachmentRefInput: input }
      if (id === '@hcengineering/presentation') return presentation
      if (id in dependencies) return dependencies[id]
      throw new Error(`Unexpected dependency ${id}`)
    })
    return exports.default as Constructor
  }
  const input = component(
    `<script>
    import { createEventDispatcher } from 'svelte'
    export let content, objectId, loading, attachments = new Map()
    export function removeDraft() {}
    const dispatch = createEventDispatcher()
  </script><button on:click={() => dispatch('message', { message: 'hello', attachments: 0 })}>Send</button>`,
    'Input.svelte'
  )
  const extension = component(
    `<script>
    import { registerExtension } from 'fixture'
    export let extension, props
    registerExtension(props)
  </script>`,
    'Extension.svelte'
  )
  const registered = component(
    `<script>
    import { registerExtension } from 'fixture'
    export let onMessageCreated
    registerExtension({ onMessageCreated })
  </script>`,
    'Registered.svelte'
  )
  const dynamic = component(
    '<script>export let is, props = {}</script><svelte:component this={is} {...props}/>',
    'Dynamic.svelte'
  )
  const extensionPath = resolve(
    __dirname,
    '../../../../packages/presentation/src/components/extensions/ComponentExtensions.svelte'
  )
  const actualExtension = realExtension ? component(readFileSync(extensionPath, 'utf8'), extensionPath) : extension
  const store = {
    subscribe: (subscriber: (value: object) => void) => {
      subscriber({})
      return () => {}
    }
  }
  const presentation = {
    ComponentExtensions: actualExtension,
    createQuery: () => ({ query: () => {}, unsubscribe: () => {} }),
    DraftController: class {
      save (): void {}
      remove (): void {}
    },
    draftsStore: store,
    getClient: () => client
  }
  const filename = resolve(__dirname, '../components/chat-message/ChatMessageInput.svelte')
  const Target = component(readFileSync(filename, 'utf8'), filename)
  const target = document.createElement('div')
  document.body.appendChild(target)
  const instance = new Target({
    target,
    props: {
      object,
      shouldSaveDraft: false,
      ...(editing ? { chatMessage: { _id: 'existing', message: 'old', attachments: 0 } } : {})
    }
  })
  const registerObserver = (): void => {
    if (register === undefined) throw new Error('Extension did not register')
    if (rejectObserver) {
      register(async () => {
        throw new Error('observer')
      })
    }
    register(observer)
  }
  if (!realExtension) registerObserver()
  return {
    registerObserver,
    send: () => {
      target.querySelector('button')?.click()
    },
    cleanup: () => {
      instance.$destroy()
      target.remove()
    },
    errors,
    observer
  }
}

describe('registered chat composer extensions', () => {
  it('delivers successful creates to a mounted registered component', async () => {
    const fixture = mount(true, false, false, false, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    fixture.registerObserver()
    fixture.send()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fixture.observer).toHaveBeenCalledWith(expect.objectContaining({ _id: 'new-message', message: 'hello' }))
    fixture.cleanup()
  })
  it('does not notify after an unsuccessful commit', async () => {
    const fixture = mount(false)
    fixture.send()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fixture.observer).not.toHaveBeenCalled()
    fixture.cleanup()
  })
  it('notifies after a successful commit even when analytics lookup fails', async () => {
    const fixture = mount(true, true)
    fixture.send()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fixture.observer).toHaveBeenCalledTimes(1)
    fixture.cleanup()
  })
  it('does not notify when editing an existing message', async () => {
    const fixture = mount(true, false, false, true)
    fixture.send()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fixture.observer).not.toHaveBeenCalled()
    fixture.cleanup()
  })
  it('reports an async observer rejection and notifies other observers', async () => {
    const fixture = mount(true, false, true)
    fixture.send()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fixture.observer).toHaveBeenCalledTimes(1)
    expect(fixture.errors).toHaveBeenCalledWith(expect.objectContaining({ message: 'observer' }))
    fixture.cleanup()
  })
})
