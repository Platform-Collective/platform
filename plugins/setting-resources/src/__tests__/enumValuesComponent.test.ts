/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { existsSync, readFileSync } from 'fs'
import { dirname, resolve } from 'path'
import { compile, preprocess } from 'svelte/compiler'
import {
  createSourceFile,
  isCallExpression,
  isStringLiteral,
  ModuleKind,
  type Node,
  ScriptTarget,
  transpileModule
} from 'typescript'
import type { DocumentUpdate, Enum, Ref } from '@hcengineering/core'

interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => MountedComponent

interface ReadableStore<T> {
  subscribe: (run: (value: T) => void) => () => void
}

interface PopupEntry {
  id: string
  is: ComponentConstructor
  props: Record<string, unknown>
  onClose?: (result: unknown) => void
  close: () => void
}

interface EnumFixture {
  component: MountedComponent
  update: jest.Mock<Promise<unknown>, [Enum, DocumentUpdate<Enum>]>
  settle: () => Promise<void>
  destroy: () => void
}

const settingStrings = JSON.parse(readFileSync(resolve(__dirname, '../../../setting-assets/lang/en.json'), 'utf8')) as {
  string: Record<string, string>
}
const presentationStrings = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../packages/presentation/lang/en.json'), 'utf8')
) as { string: Record<string, string> }
const translations = { ...settingStrings.string, ...presentationStrings.string }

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

function requiredModules (code: string): string[] {
  const source = createSourceFile('module.js', code, ScriptTarget.ES2022, true)
  const modules: string[] = []
  function visit (node: Node): void {
    if (
      isCallExpression(node) &&
      node.expression.getText(source) === 'require' &&
      node.arguments.length === 1 &&
      isStringLiteral(node.arguments[0])
    ) {
      modules.push(node.arguments[0].text)
    }
    node.forEachChild(visit)
  }
  source.forEachChild(visit)
  return modules
}

async function mountEnum (enumValues: string[]): Promise<EnumFixture> {
  const value = createEnum(enumValues)
  const update = jest.fn<Promise<unknown>, [Enum, DocumentUpdate<Enum>]>()
  const client = {
    update,
    getModel: () => ({
      findObject: () => value,
      findAllSync: () => []
    }),
    getHierarchy: () => ({ isDerived: () => false })
  }
  const cache = new Map<string, { exports: Record<string, unknown> }>()
  const compiled = new Map<string, string>()
  const pending = new Map<string, Promise<void>>()
  const components = resolve(__dirname, '../components')
  const ui = resolve(__dirname, '../../node_modules/@hcengineering/ui/src')
  const svelteRoot = dirname(require.resolve('svelte/package.json'))
  const svelteConfig = require('../../svelte.config.js') as { preprocess: Parameters<typeof preprocess>[1] }
  const analytics = { Analytics: { handleError: jest.fn(), setTag: jest.fn() } }
  const presentation = {
    __esModule: true,
    default: { string: { Save: 'presentation:string:Save', Match: 'presentation:string:Match' } },
    getClient: () => client,
    updateDocWithError: async (
      operations: typeof client,
      document: Enum,
      changes: DocumentUpdate<Enum>
    ): Promise<unknown> => await operations.update(document, changes)
  }
  const settingModule = jest.requireActual<Record<string, unknown>>('@hcengineering/setting')
  const setting = {
    ...settingModule,
    default: JSON.parse(JSON.stringify(settingModule.default)) as unknown
  }
  const platform = {
    ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
    getMetadata: () => undefined,
    translateCB: (label: string, _params: unknown, _language: string, callback: (translated: string) => void) => {
      callback(translations[label.split(':').pop() ?? label] ?? label)
    }
  }

  function component (filename: string): ComponentConstructor {
    return evaluate(filename).default as ComponentConstructor
  }

  function svelteRuntime (id: string): string | undefined {
    if (id === 'svelte') return resolve(svelteRoot, 'src/runtime/index.js')
    if (['svelte/internal', 'svelte/store', 'svelte/transition', 'svelte/animate'].includes(id)) {
      return resolve(svelteRoot, 'src/runtime', id.slice(7), 'index.js')
    }
    return undefined
  }

  function isUiBarrel (filename: string, id: string): boolean {
    if (!filename.startsWith(ui) || !id.startsWith('.')) return false
    const target = resolve(dirname(filename), id)
    return target === ui || target === resolve(ui, '..')
  }

  const uiEntries = [
    'components/ModernEditbox.svelte',
    'components/ModernButton.svelte',
    'components/ModernPopup.svelte',
    'components/ButtonIcon.svelte',
    'components/Label.svelte',
    'components/icons/Add.svelte',
    'components/icons/Attachment.svelte',
    'components/icons/Delete.svelte',
    'components/icons/MoreV.svelte',
    'components/icons/MoreV2.svelte',
    'popups.ts',
    'resize.ts'
  ].map((path) => resolve(ui, path))
  const uiModule: Record<string, unknown> = {
    get themeStore () {
      return themeStore
    },
    get ModernEditbox () {
      return component(resolve(ui, 'components/ModernEditbox.svelte'))
    },
    get ModernButton () {
      return component(resolve(ui, 'components/ModernButton.svelte'))
    },
    get ModernPopup () {
      return component(resolve(ui, 'components/ModernPopup.svelte'))
    },
    get ButtonIcon () {
      return component(resolve(ui, 'components/ButtonIcon.svelte'))
    },
    get Label () {
      return component(resolve(ui, 'components/Label.svelte'))
    },
    get IconAdd () {
      return component(resolve(ui, 'components/icons/Add.svelte'))
    },
    get IconAttachment () {
      return component(resolve(ui, 'components/icons/Attachment.svelte'))
    },
    get IconDelete () {
      return component(resolve(ui, 'components/icons/Delete.svelte'))
    },
    get IconMoreV () {
      return component(resolve(ui, 'components/icons/MoreV.svelte'))
    },
    get IconMoreV2 () {
      return component(resolve(ui, 'components/icons/MoreV2.svelte'))
    },
    get showPopup () {
      return evaluate(resolve(ui, 'popups.ts')).showPopup
    },
    get eventToHTMLElement () {
      return evaluate(resolve(ui, 'popups.ts')).eventToHTMLElement
    },
    get resizeObserver () {
      return evaluate(resolve(ui, 'resize.ts')).resizeObserver
    }
  }

  function resolveLocal (filename: string, id: string): string | undefined {
    if (!id.startsWith('.')) return undefined
    const resolved = resolve(dirname(filename), id)
    if (existsSync(resolved) && /\.(?:ts|svelte|js)$/.test(resolved)) return resolved
    for (const extension of ['ts', 'svelte', 'js']) {
      if (existsSync(`${resolved}.${extension}`)) return `${resolved}.${extension}`
    }
    for (const extension of ['ts', 'js']) {
      if (existsSync(resolve(resolved, `index.${extension}`))) return resolve(resolved, `index.${extension}`)
    }
    return undefined
  }

  async function prepare (filename: string): Promise<void> {
    if (compiled.has(filename)) return
    const existing = pending.get(filename)
    if (existing !== undefined) {
      await existing
      return
    }
    const task = (async () => {
      let source = readFileSync(filename, 'utf8')
      if (filename.endsWith('.svelte')) {
        const processed = await preprocess(source, svelteConfig.preprocess, { filename })
        source = compile(processed.code ?? source, { filename, generate: 'dom', css: 'external' }).js.code
      }
      const code = transpileModule(source, {
        compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, esModuleInterop: true }
      }).outputText
      compiled.set(filename, code)
      for (const id of requiredModules(code)) {
        if (isUiBarrel(filename, id)) continue
        if (id.endsWith('/disclose-version')) continue
        const dependency = svelteRuntime(id) ?? resolveLocal(filename, id)
        if (dependency !== undefined) await prepare(dependency)
      }
    })()
    pending.set(filename, task)
    try {
      await task
    } finally {
      pending.delete(filename)
    }
  }

  function evaluate (filename: string): Record<string, unknown> {
    const cached = cache.get(filename)
    if (cached !== undefined) return cached.exports
    const code = compiled.get(filename)
    if (code === undefined) throw new Error(`Component was not prepared: ${filename}`)
    const module: { exports: Record<string, unknown> } = { exports: {} }
    cache.set(filename, module)
    const localRequire = (id: string): unknown => {
      if (id === '@hcengineering/ui') return uiModule
      if (id === '@hcengineering/presentation') return presentation
      if (id === '@hcengineering/setting') return setting
      if (id === '@hcengineering/platform') return platform
      if (id === '@hcengineering/analytics') return analytics
      if (id === '@hcengineering/theme') return { themeStore }
      if (isUiBarrel(filename, id)) return uiModule
      if (id.endsWith('/disclose-version')) return {}
      const runtime = svelteRuntime(id)
      if (runtime !== undefined) return evaluate(runtime)
      const local = resolveLocal(filename, id)
      if (local !== undefined) return evaluate(local)
      return require(id)
    }
    // Execute only the trusted local sources compiled above against Jest's jsdom global.
    // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval, secure-coding/no-unsafe-deserialization
    new Function('require', 'module', 'exports', code)(localRequire, module, module.exports)
    return module.exports
  }

  await Promise.all(
    [...uiEntries, resolve(components, 'EnumValues.svelte')].map(async (entry) => {
      await prepare(entry)
    })
  )
  const { tick } = evaluate(svelteRuntime('svelte') as string) as unknown as { tick: () => Promise<void> }
  const { writable } = evaluate(svelteRuntime('svelte/store') as string) as unknown as {
    writable: <T>(initial: T) => ReadableStore<T>
  }
  const themeStore: ReadableStore<{ language: string, fontSize: number }> = writable({ language: 'en', fontSize: 16 })
  const popupHost = document.createElement('div')
  document.body.appendChild(popupHost)
  let popupComponent: { id: string, instance: MountedComponent } | undefined
  const popupstore = evaluate(resolve(ui, 'popups.ts')).popupstore as ReadableStore<PopupEntry[]>
  const unsubscribe = popupstore.subscribe((entries) => {
    const current = entries[0]
    if (current?.id === popupComponent?.id) return
    popupComponent?.instance.$destroy()
    popupComponent = undefined
    if (current === undefined) return
    const Popup = current.is
    const instance = new Popup({ target: popupHost, props: current.props })
    instance.$on('close', (event) => {
      current.onClose?.(event.detail)
      current.close()
    })
    popupComponent = { id: current.id, instance }
  })
  const EnumValues = component(resolve(components, 'EnumValues.svelte'))
  const mounted = new EnumValues({ target: document.body, props: { value } })
  return {
    component: mounted,
    update,
    settle: async () => {
      for (let i = 0; i < 5; i++) {
        await Promise.resolve()
        await tick()
      }
    },
    destroy: () => {
      mounted.$destroy()
      unsubscribe()
      popupComponent?.instance.$destroy()
      popupHost.remove()
    }
  }
}

function click (element: Element): void {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

function optionRow (): Element {
  const row = document.querySelector('.hulyTableAttr-content__row')
  if (row === null) throw new Error('Missing enum option row')
  return row
}

async function removeFirstOption (fixture: EnumFixture): Promise<void> {
  const menu = optionRow().querySelector('.hulyButton.type-button-icon')
  if (menu === null) throw new Error('Missing option menu button')
  click(menu)
  await fixture.settle()
  const remove = document.querySelector('.hulyPopup-row')
  if (remove === null) throw new Error('Missing rendered Delete menu item')
  click(remove)
  await fixture.settle()
}

describe('rendered enum option removal retries', () => {
  jest.setTimeout(30000)

  beforeAll(() => {
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        observe (): void {}
        unobserve (): void {}
        disconnect (): void {}
      }
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('retries a failed removal through Enter on the ordinary inline editor with the original $pull', async () => {
    const fixture = await mountEnum(['a', 'b'])
    try {
      fixture.update.mockRejectedValueOnce(new Error('Write failed')).mockResolvedValueOnce({})
      await removeFirstOption(fixture)
      expect(fixture.update).toHaveBeenCalledTimes(1)
      expect(fixture.update).toHaveBeenNthCalledWith(1, expect.anything(), { $pull: { enumValues: 'a' } })

      const input = optionRow().querySelector('input')
      if (input === null) throw new Error('Missing inline option input')
      input.focus()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await fixture.settle()

      expect(fixture.update).toHaveBeenCalledTimes(2)
      expect(fixture.update).toHaveBeenNthCalledWith(2, expect.anything(), { $pull: { enumValues: 'a' } })
    } finally {
      fixture.destroy()
    }
  })

  it('keeps Save reachable after the final option fails and retries that $pull from Save', async () => {
    const fixture = await mountEnum(['only'])
    try {
      fixture.update.mockRejectedValueOnce(new Error('Write failed')).mockResolvedValueOnce({})
      await removeFirstOption(fixture)
      expect(fixture.update).toHaveBeenCalledTimes(1)

      const save = Array.from(document.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Save'
      )
      expect(save).toBeDefined()
      if (save === undefined) throw new Error('Missing Save button')
      click(save)
      await fixture.settle()

      expect(fixture.update).toHaveBeenCalledTimes(2)
      expect(fixture.update).toHaveBeenNthCalledWith(2, expect.anything(), { $pull: { enumValues: 'only' } })
      expect(
        Array.from(document.querySelectorAll('button')).some((button) => button.textContent?.trim() === 'Save')
      ).toBe(false)
    } finally {
      fixture.destroy()
    }
  })
})
