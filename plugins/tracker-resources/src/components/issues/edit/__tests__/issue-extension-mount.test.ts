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

async function renderIssue (readonly: boolean): Promise<{ target: HTMLElement, close: () => void }> {
  const cache = new Map<string, { exports: Record<string, unknown> }>()
  const root = dirname(require.resolve('svelte/package.json'))
  const options = { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
  const issue = { _id: 'issue-1', title: 'Example', identifier: 'T-1', space: 'space-1', attachedTo: 'none' }
  const tracker = {
    ids: { NoParent: 'none' },
    class: { Issue: 'issue' },
    icon: {},
    string: {},
    component: {},
    extensions: { EditIssueActions: 'actions', EditIssueTitle: 'title', EditIssueHeader: 'header' }
  }
  const view = { extensions: { EditDocTitleExtension: 'doc-title' }, action: {}, mixin: {} }
  const store = (value: unknown): { subscribe: (subscriber: (v: unknown) => void) => () => void } => ({
    subscribe: (subscriber: (v: unknown) => void) => {
      subscriber(value)
      return () => {}
    }
  })
  const client = {
    getHierarchy: () => ({ getAttribute: () => ({}) }),
    findAll: async (_class: unknown, query: { extension: string }) =>
      query.extension === 'actions' ? [{ component: action, props: {}, extension: 'actions' }] : [],
    update: async () => {}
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
  function loadRuntime (filename: string): Record<string, unknown> {
    const existing = cache.get(filename)
    if (existing !== undefined) return existing.exports
    const mod: { exports: Record<string, unknown> } = { exports: {} }
    cache.set(filename, mod)
    return evaluate(readFileSync(filename, 'utf8'), mod, (id) => {
      if (id === 'svelte' || id.startsWith('svelte/')) return runtime(id)
      if (id.startsWith('.')) return loadRuntime(resolve(dirname(filename), id))
      return require(id)
    })
  }
  function runtime (id: string): Record<string, unknown> {
    return loadRuntime(resolve(root, 'src/runtime', id === 'svelte' ? 'index.js' : `${id.slice(7)}/index.js`))
  }
  function component (source: string, filename: string): Constructor {
    const javascript = source.replace(/<script lang="ts">([\s\S]*?)<\/script>/, (_, script: string) => {
      const output = transpileModule(script, {
        compilerOptions: { ...options, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
      })
      return `<script>${output.outputText}</script>`
    })
    const code = compile(javascript, { filename, generate: 'dom', css: 'external' }).js.code
    return evaluate(code, { exports: {} }, (id) => {
      if (id.endsWith('/disclose-version')) return {}
      if (id === 'svelte' || id.startsWith('svelte/')) return runtime(id)
      if (filename.endsWith('ComponentExtensions.svelte')) {
        if (id === '@hcengineering/ui') return { Component: dynamic }
        if (id === '../../plugin') return { default: { class: { ComponentPointExtension: 'extension' } } }
        if (id === '../../utils') return { getClient: () => client }
        if (id === '@hcengineering/core') return { getCurrentAccount: () => ({}), hasAccountRole: () => true }
      }
      if (id in mocks) return mocks[id]
      if (id.endsWith('.svelte')) return { default: blank }
      throw new Error(`Unexpected dependency ${id}`)
    }).default as Constructor
  }
  const blank = component('<slot/>', 'Blank.svelte')
  const panel = component(
    '<slot name="title"/><slot name="pre-utils"/><slot name="utils"/><slot/><slot name="custom-attributes"/>',
    'Panel.svelte'
  )
  const dynamic = component(
    '<script>export let is, props = {}</script><svelte:component this={is} {...props}/>',
    'Dynamic.svelte'
  )
  const action = component(
    '<script>export let object, readonly</script><span data-test="issue-action">{object._id}:{readonly}</span>',
    'Action.svelte'
  )
  const extensionPath = resolve(
    __dirname,
    '../../../../../../../packages/presentation/src/components/extensions/ComponentExtensions.svelte'
  )
  const extension = component(readFileSync(extensionPath, 'utf8'), extensionPath)
  const mocks: Record<string, unknown> = {
    '@hcengineering/attachment-resources': { AttachmentStyleBoxCollabEditor: blank },
    '@hcengineering/core': { SortingOrder: { Descending: -1 } },
    '@hcengineering/panel': { Panel: panel },
    '@hcengineering/presentation': {
      default: { string: {} },
      ActionContext: blank,
      ComponentExtensions: extension,
      contextStore: store({ getLastContext: () => undefined }),
      createQuery: () => ({
        query: (_class: unknown, _query: unknown, onIssues: (v: unknown[]) => void) => {
          onIssues([issue])
          return false
        }
      }),
      getClient: () => client
    },
    '@hcengineering/setting': { default: { icon: {}, string: {} } },
    '@hcengineering/task-resources': { taskTypeStore: store(new Map()), typeStore: store(new Map()) },
    '@hcengineering/tracker': { TrackerEvents: {} },
    '@hcengineering/ui': {
      Button: blank,
      Component: dynamic,
      EditBox: blank,
      FocusHandler: blank,
      Label: blank,
      createFocusManager: () => ({})
    },
    '@hcengineering/task': {},
    '@hcengineering/view': { default: view },
    '@hcengineering/view-resources': { DocNavLink: blank, ParentsNavigator: blank, RelationsEditor: blank },
    '@hcengineering/notification-resources': {
      InboxNotificationsClientImpl: { getClient: () => ({ readDoc: async () => {} }) }
    },
    '@hcengineering/analytics': { Analytics: { handleEvent: () => {} } },
    '../../../issue-title': {},
    '../../../issues': { getIssueIdByIdentifier: async () => 'issue-1', generateIssueShortLink: () => 'link' },
    '../../../utils': { canEditIssue: async () => true },
    '../../../plugin': { default: tracker },
    './can-close-issue': {}
  }
  const filename = resolve(__dirname, '../EditIssue.svelte')
  const Target = component(readFileSync(filename, 'utf8'), filename)
  const target = document.createElement('div')
  document.body.appendChild(target)
  const instance = new Target({ target, props: { _id: 'issue-1', _class: 'issue', readonly, embedded: true } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  return {
    target,
    close: () => {
      instance.$destroy()
      target.remove()
    }
  }
}

describe('registered issue actions', () => {
  it('mounts the registered action on editable issues', async () => {
    const fixture = await renderIssue(false)
    expect(fixture.target.querySelector('[data-test="issue-action"]')?.textContent).toBe('issue-1:false')
    fixture.close()
  })
  it('hides the action on read-only issues', async () => {
    const fixture = await renderIssue(true)
    expect(fixture.target.querySelector('[data-test="issue-action"]')).toBeNull()
    fixture.close()
  })
})
