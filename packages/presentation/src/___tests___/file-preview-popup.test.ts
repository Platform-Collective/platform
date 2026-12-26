/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { existsSync, readFileSync } from 'fs'
import { dirname, extname, resolve } from 'path'
import { compile } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import type { LabelAndProps } from '@hcengineering/ui'
import { concatLink } from '@hcengineering/core'
import type { DrawingData, DrawingProps as CanvasProps } from '../drawing'
import type { CommandUid, DrawLineCmd } from '../drawingCommand'
import '@testing-library/jest-dom'

interface TranslationCatalog {
  string: Record<string, string>
}

const english = JSON.parse(readFileSync(resolve(__dirname, '../../lang/en.json'), 'utf8')) as TranslationCatalog

interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
  $set: (props: Record<string, unknown>) => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => MountedComponent

interface PreviewFixture {
  popup: MountedComponent
  actionHandler: Pick<MountedComponent, '$destroy'>
  cover: (entry?: object) => void
  modes: unknown[]
  actions: string[]
  navigations: number[]
  buttonTooltips: LabelAndProps[]
  pendingActions: PendingAction[]
  tick: () => Promise<void>
  fileUrls: jest.Mock<string, [string, string, string?]>
  finishPreviewType: () => Promise<void>
}

interface PreviewStorage {
  getFileUrl: (workspace: string, file: string, filename?: string) => string
}

type StorageConstructor = new (baseUrl: string) => PreviewStorage

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

interface PendingAction {
  id: string
  resolveResource: () => void
  completed: Promise<void>
}

interface KeyAction {
  action: string
  keyBinding: string[]
}

interface ContextStoreValue {
  getLastContext: () => { mode: unknown } | undefined
}

interface DrawingProps {
  drawingAvailable: boolean
  drawingEditable?: boolean
  createDrawing: (data: unknown) => Promise<unknown>
  drawings?: unknown[]
  loadDrawings?: () => Promise<unknown[]>
}

interface PreviewOptions {
  contentType?: string
  useDrawingBoard?: boolean
  omitTitle?: boolean
  headerWidth?: number
  drawingProps?: DrawingProps
  name?: string
  showIcon?: boolean
  fullSize?: boolean
  navigable?: boolean
  file?: string
  storage?: 'front' | 'datalake'
}

function createDeferred<T> (): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  if (resolvePromise === undefined) throw new Error('Missing deferred resolver')
  return { promise, resolve: resolvePromise }
}

// Resolve sources of presentation's own dependencies through its node_modules links.
function dependencySource (name: string, path: string): string {
  return resolve(__dirname, '../../node_modules/@hcengineering', name, path)
}

// Load the browser runtime together with compiled components, without replacing
// their lifecycle or event forwarding.
// This is a synthetic focus/action-dispatch fixture: actions and selection are
// invented, most cases supply no file, and most drawing object tests only exercise
// the callback wrapper. Consecutive-save cases mount the real DrawingBoard and
// command processor with a minimal button and synthetic canvas action.
// Modal, ButtonIcon, ButtonBase and Label are real in the normal fixture.
// Keyboard actions go through a stand-in for view-resources' ActionHandler (see below).
// General Button, DownloadFileButton, FileTypeIcon, Header, Scroller, content and
// extensions are normally slot replacements; registerFocus is stubbed. The missing-title
// case also replaces Modal to omit its title slot.
// Storage cases additionally load real FilePreview, DownloadFileButton, FileTypeIcon,
// presentation getFileUrl, FrontStorage/DatalakeStorage and path encoding. Metadata,
// preview-type lookup, resize observation and upload helpers are stubs. A synthetic
// file ID exercises URL forwarding/download attributes, without fetching a blob.
// FilePreview's SCSS is removed before compilation; no fixture attaches CSS.
// It does not cover image rendering/switching, actual selection/navigation, the
// popup host (showPopup/PopupInstance, emulated by destroying the popup on close),
// the ProseMirror editor itself, CSS, native Enter/Space button activation,
// persistence or assistive-technology announcements. Translation uses the English catalog.
function createPreview (options: PreviewOptions = {}): PreviewFixture {
  const cache = new Map<string, { exports: Record<string, unknown> }>()
  const svelteRoot = dirname(require.resolve('svelte/package.json'))
  const components = resolve(__dirname, '../components')
  const ui = dependencySource('ui', 'src/components')
  const storageClients = dependencySource('storage-client', 'src/client')
  const modes: unknown[] = []
  const actions: string[] = []
  const navigations: number[] = []
  const buttonTooltips: LabelAndProps[] = []
  const pendingActions: PendingAction[] = []
  const previewType = createDeferred<undefined>()
  let storage: PreviewStorage | undefined
  const fileUrls = jest.fn<string, [string, string, string?]>((workspace, file, filename) => {
    if (storage === undefined) throw new Error('Missing fixture storage')
    return storage.getFileUrl(workspace, file, filename)
  })
  const compilerOptions = { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
  const mockedImports = [
    '../index',
    '../plugin',
    '..',
    '../focus',
    '../tooltips',
    '../filetypes',
    '../drawing',
    '../preview',
    '../image',
    '../upload',
    './plugin',
    './filetypes',
    'uuid'
  ]

  function load (filename: string): Record<string, unknown> {
    const cached = cache.get(filename)
    if (cached !== undefined) return cached.exports
    const module = { exports: {} }
    cache.set(filename, module)
    let source = readFileSync(filename, 'utf8')
    if (filename.endsWith('.svelte')) {
      if (filename === resolve(components, 'FilePreview.svelte')) {
        source = source.replace(/<style[\s\S]*?<\/style>/, '')
      }
      source = source.replace(/<script lang="ts">([\s\S]*?)<\/script>/, (_, script: string) => {
        const result = transpileModule(script, {
          compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022, verbatimModuleSyntax: true }
        })
        return `<script>${result.outputText}</script>`
      })
      source = compile(source, { filename, generate: 'dom', css: 'external' }).js.code
    }
    const code = transpileModule(source, { compilerOptions }).outputText
    const localRequire = (id: string): unknown => {
      if (id === 'svelte' || id === 'svelte/internal' || id === 'svelte/store' || id === 'svelte/transition') {
        return load(resolve(svelteRoot, 'src/runtime', id === 'svelte' ? 'index.js' : `${id.slice(7)}/index.js`))
      }
      if (id.endsWith('/disclose-version')) return {}
      if (id === '../context') return load(resolve(components, '../context.ts'))
      if (id === '../file') return load(resolve(components, '../file.ts'))
      if (id === 'yjs') return jest.requireActual<Record<string, unknown>>('yjs')
      if (id === './utils' && filename.startsWith(storageClients)) return load(resolve(storageClients, 'utils.ts'))
      if (id.startsWith('@hcengineering/') || mockedImports.includes(id)) return mocks
      if (id.endsWith('.svelte')) {
        if (id === './FilePreview.svelte' && options.useDrawingBoard === true) {
          return load(resolve(__dirname, 'PreviewDrawingBoard.svelte'))
        }
        if (id === './FilePreview.svelte' && options.drawingProps !== undefined && options.storage === undefined) {
          return { default: drawingPreview }
        }
        if (id === '../components/DrawingBoard.svelte' && options.useDrawingBoard === true) {
          return load(resolve(components, 'DrawingBoard.svelte'))
        }
        if (['Modal', 'ButtonIcon', 'ButtonBase', 'Label'].some((name) => id === `./${name}.svelte`)) {
          return load(resolve(ui, id))
        }
        if (id === './Header.svelte' && options.headerWidth !== undefined) return load(resolve(ui, id))
        if (id === './DownloadFileButton.svelte' && options.headerWidth !== undefined) {
          return { default: downloadButton }
        }
        if (id === './ActionContext.svelte') return load(resolve(components, id))
        if (
          options.storage !== undefined &&
          ['FilePreview', 'DownloadFileButton', 'FileTypeIcon'].some((name) => id === `./${name}.svelte`)
        ) {
          return load(resolve(components, id))
        }
        return { default: slot }
      }
      const resolved = resolve(dirname(filename), id)
      // Compile real relative TypeScript sources when the import omits the extension.
      if (id.startsWith('.') && extname(id) === '' && !existsSync(resolved) && existsSync(`${resolved}.ts`)) {
        return load(`${resolved}.ts`)
      }
      return load(resolved)
    }
    // Execute locally compiled modules in the same browser realm as the mounted components.
    // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
    new Function('require', 'module', 'exports', code)(localRequire, module, module.exports)
    return module.exports
  }

  function createSlot (markup: string): ComponentConstructor {
    const slotCode = compile(markup, { generate: 'dom' }).js.code
    const slotModule: { exports: { default?: ComponentConstructor } } = { exports: {} }
    const slotRequire = (id: string): unknown => {
      return id.endsWith('/disclose-version') ? {} : load(resolve(svelteRoot, 'src/runtime/internal/index.js'))
    }
    // Execute the compiled slot with the same runtime as the components above.
    // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
    new Function('require', 'module', 'exports', transpileModule(slotCode, { compilerOptions }).outputText)(
      slotRequire,
      slotModule,
      slotModule.exports
    )
    if (slotModule.exports.default === undefined) throw new Error('Missing compiled slot component')
    return slotModule.exports.default
  }

  const slot = createSlot('<slot name="beforeTitle"/><slot name="title"/><slot name="actions"/><slot/>')
  const drawingPreview = createSlot(
    '<script>export let props;</script><div data-drawing-preview on:preview-props={(event) => event.detail(props)}></div>'
  )
  const downloadButton = createSlot('<button>Download</button>')
  const modalWithoutTitle = createSlot('<slot name="beforeTitle"/><slot name="actions"/><slot/>')
  const { writable, get } = load(resolve(svelteRoot, 'src/runtime/store/index.js')) as {
    writable: (value: unknown) => unknown
    get: (store: unknown) => unknown
  }
  const { tick } = load(resolve(svelteRoot, 'src/runtime/index.js')) as { tick: () => Promise<void> }
  const modalStore = writable([]) as { set: (items: object[]) => void }
  const mocks = {
    modalStore,
    default: {
      string: { DocumentPreview: 'DocumentPreview' },
      extension: {},
      metadata: { WorkspaceUuid: 'workspace', FileStorage: 'storage' }
    },
    Analytics: { handleError: jest.fn() },
    SortingOrder: { Descending: -1 },
    generateId: () => 'preview',
    concatLink,
    getMetadata: (key: string): unknown => {
      if (key === 'workspace') return 'w'
      if (key === 'storage') return { getFileUrl: fileUrls }
      throw new Error(`Unexpected metadata key: ${key}`)
    },
    // eslint-disable-next-line @typescript-eslint/promise-function-async
    getPreviewType: () => previewType.promise,
    resizeObserver: (node: HTMLElement, resize: (element: HTMLElement) => void) => {
      Object.defineProperty(node, 'clientWidth', { value: options.headerWidth ?? window.innerWidth })
      resize(node)
      return {}
    },
    getEmbeddedLabel: (value: string) => value,
    translateCB: (label: string, _params: unknown, _language: string, callback: (value: string) => void) => {
      callback(english.string[label])
    },
    drawing: (node: HTMLElement, drawingOptions: CanvasProps) => {
      let current = drawingOptions
      node.dataset.drawingBoard = ''
      const draw = (event: Event): void => {
        if (!current.readonly && current.cmdAdded !== undefined) {
          current.cmdAdded((event as CustomEvent<DrawLineCmd>).detail)
          event.preventDefault()
        }
      }
      node.addEventListener('test-stroke', draw)
      return {
        update: (next: CanvasProps): void => {
          current = next
        },
        destroy: (): void => {
          node.removeEventListener('test-stroke', draw)
        }
      }
    },
    tooltip: (node: HTMLElement, options: LabelAndProps | undefined) => {
      if (node instanceof HTMLButtonElement && options !== undefined) buttonTooltips.push(options)
      return {}
    },
    registerFocus: () => ({ idx: -1 }),
    themeStore: writable({ language: 'en' }),
    deviceOptionsStore: writable({ docHeight: 1000, fontSize: 16 }),
    previewTypes: writable([]),
    ComponentExtensions: slot,
    Component: slot,
    Loading: slot,
    IconScribble: 'draw',
    get Button () {
      return options.useDrawingBoard === true ? load(resolve(__dirname, 'PreviewButton.svelte')).default : slot
    },
    get Label () {
      return load(resolve(ui, 'Label.svelte')).default
    },
    get Modal () {
      return options.omitTitle === true ? modalWithoutTitle : load(resolve(ui, 'Modal.svelte')).default
    },
    get ButtonIcon () {
      return load(resolve(ui, 'ButtonIcon.svelte')).default
    }
  }
  if (options.storage !== undefined) {
    const storageName = options.storage === 'front' ? 'FrontStorage' : 'DatalakeStorage'
    const Storage = load(resolve(storageClients, `${options.storage}.ts`))[storageName] as StorageConstructor
    storage = new Storage('https://files.example')
  }
  function getContextActions (mode: unknown): KeyAction[] {
    modes.push(mode)
    return mode === 'browser'
      ? ['ArrowLeft', 'ArrowRight', 'Enter', ' '].map((key) => ({ action: key, keyBinding: [key] }))
      : []
  }

  async function getActionResource (action: string): Promise<() => void> {
    const resource = createDeferred<() => void>()
    const completed = createDeferred<undefined>()
    pendingActions.push({
      id: action,
      resolveResource: () => {
        resource.resolve(() => {
          actions.push(action)
          completed.resolve(undefined)
        })
      },
      completed: completed.promise
    })
    return await resource.promise
  }

  // Stand-in for view-resources' ActionHandler, which presentation cannot depend on. It applies the same
  // rule: a focused input, button or textarea selects input-mode actions, any other target uses the mode
  // of the last ActionContext. Actions are cached per target and their resources resolve asynchronously.
  function createActionHandler (): Pick<MountedComponent, '$destroy'> {
    const { contextStore } = load(resolve(components, '../context.ts')) as { contextStore: unknown }
    let currentElement: EventTarget | null = null
    let currentActions: KeyAction[] = []
    function handleKeys (evt: KeyboardEvent): void {
      const context = (get(contextStore) as ContextStoreValue).getLastContext()
      if (context?.mode === 'none') return
      if (currentElement !== evt.target) {
        currentElement = evt.target
        const tag = evt.target instanceof HTMLElement ? evt.target.tagName.toLowerCase() : ''
        currentActions = getContextActions(['input', 'button', 'textarea'].includes(tag) ? 'input' : context?.mode)
      }
      const action = currentActions.find((it) => it.keyBinding.includes(evt.key))
      if (action === undefined) return
      evt.preventDefault()
      void getActionResource(action.action).then((run) => {
        run()
      })
    }
    window.addEventListener('keydown', handleKeys)
    return {
      $destroy: () => {
        window.removeEventListener('keydown', handleKeys)
      }
    }
  }

  const Preview = load(resolve(components, 'FilePreviewPopup.svelte')).default as ComponentConstructor
  const actionHandler = createActionHandler()
  const popup = new Preview({
    target: document.body,
    props: {
      name: Object.prototype.hasOwnProperty.call(options, 'name') ? options.name : 'image.png',
      showIcon: options.showIcon ?? true,
      fullSize: options.fullSize ?? false,
      navigable: options.navigable ?? false,
      contentType: options.contentType ?? 'image/png',
      metadata: undefined,
      file: options.file,
      props: options.drawingProps
    }
  })
  popup.$on('navigate', (event) => navigations.push(event.detail))
  return {
    popup,
    actionHandler,
    cover: (entry: object = {}) => {
      modalStore.set([entry])
    },
    modes,
    actions,
    navigations,
    buttonTooltips,
    pendingActions,
    tick,
    fileUrls,
    finishPreviewType: async (): Promise<void> => {
      previewType.resolve(undefined)
      await previewType.promise
      await tick()
    }
  }
}

describe('file preview keyboard focus', () => {
  let preview: ReturnType<typeof createPreview>

  afterEach(() => {
    preview?.popup.$destroy()
    preview?.actionHandler.$destroy()
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  function press (key: string): void {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }))
  }

  async function pressAction (key: string): Promise<void> {
    const previousActions = [...preview.actions]
    press(key)
    expect(preview.pendingActions).toHaveLength(1)
    const request = preview.pendingActions.shift()
    if (request === undefined) throw new Error('Missing action resource request')
    expect(request.id).toBe(key)
    expect(preview.actions).toEqual(previousActions)
    request.resolveResource()
    await request.completed
  }

  it('keeps browser arrow actions for non-image previews', async () => {
    const focus = jest.spyOn(HTMLElement.prototype, 'focus')
    preview = createPreview({ contentType: 'application/pdf' })
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(document.activeElement?.classList.contains('antiTitle')).toBe(true)
    expect(document.querySelector('.hulyModal-container')?.parentElement).toBe(document.body)
    await pressAction('ArrowRight')
    await pressAction('ArrowLeft')
    expect(preview.modes).toEqual(['browser'])
    expect(preview.actions).toEqual(['ArrowRight', 'ArrowLeft'])
  })

  it('recovers removed control focus and yields body arrows to a newer popup', async () => {
    preview = createPreview()
    const modal = document.querySelector('.hulyModal-container')
    if (modal === null) throw new Error('Missing modal')
    const button = modal.appendChild(document.createElement('button'))
    button.focus()
    button.remove()
    await preview.tick()
    expect(document.activeElement).toBe(document.querySelector('.antiTitle'))
    const title = document.querySelector<HTMLElement>('.antiTitle')
    title?.blur()
    press('ArrowRight')
    expect(preview.pendingActions).toHaveLength(0)
    preview.cover()
    await pressAction('ArrowRight')
  })

  it('keeps focus and body arrows in the preview under an ordinary tooltip', async () => {
    preview = createPreview()
    const modal = document.querySelector('.hulyModal-container')
    if (modal === null) throw new Error('Missing modal')
    const button = modal.appendChild(document.createElement('button'))
    preview.cover({ type: 'tooltip', kind: 'tooltip' })
    button.focus()
    button.remove()
    await preview.tick()
    expect(document.activeElement).toBe(document.querySelector('.antiTitle'))

    const title = document.querySelector<HTMLElement>('.antiTitle')
    title?.blur()
    press('ArrowDown')
    expect(preview.pendingActions).toHaveLength(0)

    preview.cover({ type: 'tooltip', kind: 'submenu' })
    await pressAction('ArrowRight')
  })

  it('emits previous and next navigation without also running legacy arrow actions', async () => {
    preview = createPreview({ navigable: true })
    press('ArrowLeft')
    press('ArrowRight')
    await preview.tick()

    expect(preview.navigations).toEqual([-1, 1])
    expect(preview.actions).toEqual([])
    expect(preview.pendingActions).toHaveLength(0)
  })

  it.each([false, true])('handles body arrow navigation with drawing edit mode %s', async (drawingEditable) => {
    preview = createPreview({
      navigable: true,
      drawingProps: { drawingAvailable: true, drawingEditable, createDrawing: async () => undefined }
    })
    document.querySelector<HTMLElement>('.antiTitle')?.blur()
    expect(document.activeElement).toBe(document.body)
    press('ArrowRight')
    expect(preview.navigations).toEqual(drawingEditable ? [] : [1])
    expect(preview.pendingActions).toHaveLength(0)
  })

  it.each(['input', 'textarea', 'select'])('keeps arrow navigation out of %s controls', async (tagName) => {
    preview = createPreview({ navigable: true })
    const content = document.querySelector('.hulyModal-content')
    if (content === null) throw new Error('Missing popup content')
    const input = content.appendChild(document.createElement(tagName))
    input.focus()
    const onKey = jest.fn()
    input.addEventListener('keydown', onKey)
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    expect(onKey).toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)

    expect(preview.navigations).toEqual([])
    expect(preview.pendingActions).toHaveLength(0)
  })

  it('keeps image navigation inactive while drawing is editable', async () => {
    preview = createPreview({
      navigable: true,
      drawingProps: { drawingAvailable: true, drawingEditable: true, createDrawing: async () => undefined }
    })
    press('ArrowLeft')
    press('ArrowRight')
    const buttons = document.querySelectorAll('.hulyModal-container button')
    buttons[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    buttons[3]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await preview.tick()

    expect(preview.navigations).toEqual([])
    expect(preview.pendingActions).toHaveLength(0)
  })

  it.each([390, 1280])('keeps navigation controls available at %i px', (width) => {
    window.innerWidth = width
    preview = createPreview({ navigable: true })

    expect(document.querySelectorAll('.hulyModal-container button')).toHaveLength(4)
    expect(document.querySelector('.hulyModal-content')).not.toBeNull()
  })

  it('leaves room for an ellipsized filename on the 390 px header row with the navigation arrows', async () => {
    const name = 'a-long-image-filename-that-needs-truncation.png'
    preview = createPreview({ navigable: true, headerWidth: 390, name })
    await preview.tick()

    const header = document.querySelector('.hulyHeader-container')
    expect(header?.querySelector('.hulyHeader-row:first-child .wrapped-title')).toHaveTextContent(name)
    expect(header?.querySelectorAll('.hulyHeader-row:first-child button')).toHaveLength(4)
    expect(header?.querySelector('.hulyHeader-row:nth-child(2) button')).toHaveTextContent('Download')
  })

  it('places the previous and next tooltips below their buttons', () => {
    preview = createPreview({ navigable: true, headerWidth: 1440 })
    expect(preview.buttonTooltips.map((tooltip) => tooltip.direction)).toEqual(['bottom', 'bottom'])
  })

  it('restores a full-size attachment popup to its initial size when fitting the image', () => {
    preview = createPreview({ fullSize: true })
    const sizes: boolean[] = []
    preview.popup.$on('fullsize', (event) => sizes.push(event.detail))
    const toggle = document.querySelectorAll('button')[1]
    toggle.click()
    expect(sizes).toEqual([true])
    toggle.click()
    expect(sizes).toEqual([true, true])
  })

  it('leaves arrow scrolling available after maximizing and minimizing', async () => {
    preview = createPreview()
    const sizes: boolean[] = []
    preview.popup.$on('fullsize', (event) => sizes.push(event.detail))
    const toggle = document.querySelectorAll('button')[1]
    const focus = jest.spyOn(HTMLElement.prototype, 'focus')
    for (let i = 0; i < 2; i++) {
      toggle.focus()
      focus.mockClear()
      toggle.click()
      expect(focus).toHaveBeenCalledWith({ preventScroll: true })
      for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        document.activeElement?.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
      }
      expect(preview.pendingActions).toHaveLength(0)
      expect(document.activeElement?.classList.contains('antiTitle')).toBe(true)
    }
    expect(sizes).toEqual([true, false])
    expect(preview.actions).toEqual([])
  })

  it('preserves input mode for focused buttons after a non-arrow action', async () => {
    preview = createPreview()
    await pressAction('Enter')
    const close = document.querySelector('button')
    close?.focus()
    for (const key of ['Enter', ' ', 'ArrowRight', 'ArrowLeft']) {
      press(key)
      expect(preview.modes).toEqual(['browser', 'input'])
      expect(preview.pendingActions).toHaveLength(0)
    }
    expect(preview.modes).toEqual(['browser', 'input'])
    expect(preview.actions).toEqual(['Enter'])
    expect(document.activeElement).toBe(close)
  })

  function renderedDrawingProps (): DrawingProps {
    let props: DrawingProps | undefined
    document.querySelector('[data-drawing-preview]')?.dispatchEvent(
      new CustomEvent('preview-props', {
        detail: (value: DrawingProps) => {
          props = value
        }
      })
    )
    if (props === undefined) throw new Error('Missing mounted drawing preview props')
    return props
  }

  it('initializes drawing support and handles both size changes without a title slot', async () => {
    const drawing = { _id: 'drawing' }
    const createDrawing = jest.fn<Promise<unknown>, [unknown]>().mockResolvedValue(drawing)
    const drawingProps: DrawingProps = { drawingAvailable: true, createDrawing }
    preview = createPreview({ file: 'first', omitTitle: true, drawingProps })
    expect(document.querySelector('.antiTitle')).toBeNull()
    expect(drawingProps.createDrawing).toBe(createDrawing)
    expect(renderedDrawingProps().createDrawing).not.toBe(createDrawing)

    const data = { content: 'drawing data' }
    await expect(renderedDrawingProps().createDrawing(data)).resolves.toBe(drawing)
    expect(createDrawing).toHaveBeenCalledWith(data)
    await preview.tick()
    expect(renderedDrawingProps().drawings).toEqual([drawing])

    const sizes: boolean[] = []
    preview.popup.$on('fullsize', (event) => sizes.push(event.detail))
    const toggle = document.querySelectorAll('button')[1]
    toggle.focus()
    toggle.click()
    toggle.click()
    expect(sizes).toEqual([true, false])
    expect(document.activeElement).toBe(toggle)
  })

  it('keeps drawing state updates active after the preview props change', async () => {
    const firstProps: DrawingProps = { drawingAvailable: true, createDrawing: async () => undefined, drawings: [] }
    preview = createPreview({ file: 'first', drawingProps: firstProps })
    const created = { content: 'second-drawing' }
    const createDrawing = jest.fn<Promise<unknown>, [unknown]>().mockResolvedValue(created)
    const secondProps: DrawingProps = { drawingAvailable: true, createDrawing, drawings: [] }

    preview.popup.$set({ file: 'second', props: secondProps })
    await preview.tick()
    await renderedDrawingProps().createDrawing({ content: 'second-drawing' })

    expect(createDrawing).toHaveBeenCalledWith({ content: 'second-drawing' })
    await preview.tick()
    expect(renderedDrawingProps().drawings).toEqual([created])
  })

  it('does not apply a deferred drawing save to a replacement image', async () => {
    const saving = createDeferred<unknown>()
    const createDrawing = jest.fn<Promise<unknown>, [unknown]>().mockReturnValue(saving.promise)
    const firstProps: DrawingProps = { drawingAvailable: true, createDrawing, drawings: [] }
    preview = createPreview({ file: 'first', drawingProps: firstProps })
    const save = renderedDrawingProps().createDrawing({ content: 'first-drawing' })
    const secondProps: DrawingProps = {
      drawingAvailable: true,
      createDrawing: async () => undefined,
      drawings: []
    }

    preview.popup.$set({ file: 'second', props: secondProps })
    await preview.tick()
    saving.resolve({ content: 'first-drawing' })
    await save

    expect(createDrawing).toHaveBeenCalledWith({ content: 'first-drawing' })
    await preview.tick()
    expect(renderedDrawingProps().drawings).toEqual([])
  })

  it.each(['close', 'advance'])('saves a second stroke after the first save finishes before %s', async (exit) => {
    const firstSave = createDeferred<DrawingData>()
    const save = jest.fn<Promise<DrawingData>, [unknown]>().mockReturnValueOnce(firstSave.promise).mockResolvedValue({})
    preview = createPreview({
      file: 'first',
      useDrawingBoard: true,
      drawingProps: { drawingAvailable: true, createDrawing: save, drawings: [] }
    })
    preview.popup.$on('close', () => {
      preview.popup.$destroy()
    })

    function draw (id: string): DrawLineCmd {
      const command: DrawLineCmd = {
        id: id as CommandUid,
        type: 'line',
        points: [],
        lineWidth: 1,
        erasing: false,
        penColor: 'alpha'
      }
      const board = document.querySelector('[data-drawing-board]')
      expect(board).toBeInTheDocument()
      if (board === null) throw new Error('Missing drawing board')
      expect(board.dispatchEvent(new CustomEvent('test-stroke', { detail: command, cancelable: true }))).toBe(false)
      return command
    }

    function drawingToggle (): HTMLButtonElement {
      const edit = document.querySelector<HTMLButtonElement>('[data-icon="draw"]')
      if (edit === null) throw new Error('Missing drawing toggle')
      return edit
    }

    async function toggleDrawing (): Promise<void> {
      drawingToggle().click()
      await preview.tick()
    }

    await toggleDrawing()
    const first = draw('first')
    await toggleDrawing()
    expect(save).toHaveBeenNthCalledWith(1, { content: JSON.stringify([first]) })

    const canEditDuringSave = !drawingToggle().disabled
    await toggleDrawing()
    let second = canEditDuringSave ? draw('second') : undefined
    firstSave.resolve({ content: JSON.stringify([first]) })
    await firstSave.promise
    await preview.tick()
    if (second === undefined) {
      expect(drawingToggle().disabled).toBe(false)
      await toggleDrawing()
      second = draw('second')
    }

    if (exit === 'close') {
      press('Escape')
    } else {
      preview.popup.$set({
        file: 'next',
        props: { drawings: [], drawingAvailable: true, createDrawing: jest.fn() }
      })
      await preview.tick()
    }

    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenNthCalledWith(2, { content: JSON.stringify([first, second]) })
  })

  it('keeps the current attachment drawings when an older load finishes later', async () => {
    const first = createDeferred<unknown[]>()
    const second = createDeferred<unknown[]>()
    const loadDrawings = jest
      .fn<Promise<unknown[]>, []>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const drawingProps: DrawingProps = {
      drawingAvailable: true,
      createDrawing: async () => undefined,
      loadDrawings
    }
    preview = createPreview({ file: 'first', drawingProps })
    expect(loadDrawings).toHaveBeenCalledTimes(1)

    preview.popup.$set({ file: 'second' })
    await preview.tick()
    expect(loadDrawings).toHaveBeenCalledTimes(2)
    const current = [{ _id: 'current-drawing' }]
    second.resolve(current)
    await second.promise
    await preview.tick()
    expect(renderedDrawingProps().drawings).toBe(current)

    first.resolve([{ _id: 'old-drawing' }])
    await first.promise
    await preview.tick()
    expect(renderedDrawingProps().drawings).toBe(current)
  })

  it('ignores drawing loads that finish after the popup is destroyed', async () => {
    const drawings = createDeferred<unknown[]>()
    const drawingProps: DrawingProps = {
      drawingAvailable: true,
      createDrawing: async () => undefined,
      loadDrawings: async () => await drawings.promise
    }
    preview = createPreview({ file: 'f', drawingProps })
    preview.popup.$destroy()

    drawings.resolve([{ _id: 'old-drawing' }])
    await drawings.promise
    await preview.tick()
    expect(drawingProps.drawings).toBeUndefined()
  })

  it.each(['Escape', 'the close button'])(
    'returns focus to the text editor whose image opened the preview after closing with %s',
    async (closeWith) => {
      // Shaped like the text editor: a contenteditable host whose image opens the preview on double-click
      // with the editor's popup props. The popup host is emulated by destroying the popup on close.
      const editor = document.body.appendChild(document.createElement('div'))
      editor.setAttribute('contenteditable', 'true')
      const image = editor.appendChild(document.createElement('img'))
      image.addEventListener('dblclick', () => {
        preview = createPreview({ name: '', showIcon: false, fullSize: true })
        preview.popup.$on('close', () => {
          preview.popup.$destroy()
        })
      })
      editor.focus()
      image.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      expect(document.activeElement?.classList.contains('antiTitle')).toBe(true)
      press('ArrowRight')
      press('ArrowLeft')

      const restore = jest.spyOn(editor, 'focus')
      if (closeWith === 'Escape') {
        press('Escape')
      } else {
        const close = document.querySelector('.hulyModal-container button')
        if (!(close instanceof HTMLButtonElement)) throw new Error('Missing close button')
        close.focus()
        close.click()
      }
      expect(restore).toHaveBeenCalledWith({ preventScroll: true })
      expect(document.activeElement).toBe(editor)
      expect(document.querySelector('.antiTitle')).toBeNull()

      const typed: string[] = []
      editor.addEventListener('keydown', (event) => typed.push(event.key))
      press('a')
      expect(typed).toEqual(['a'])
      expect(preview.pendingActions).toHaveLength(0)
      expect(preview.actions).toEqual([])
    }
  )

  it('does not restore focus to a removed element or away from a newer focus target', () => {
    const removed = document.body.appendChild(document.createElement('textarea'))
    removed.focus()
    preview = createPreview()
    removed.remove()
    const restoreRemoved = jest.spyOn(removed, 'focus')
    preview.popup.$destroy()
    expect(restoreRemoved).not.toHaveBeenCalled()

    const editor = document.body.appendChild(document.createElement('textarea'))
    editor.focus()
    const second = createPreview()
    const other = document.body.appendChild(document.createElement('input'))
    other.focus()
    const restoreEditor = jest.spyOn(editor, 'focus')
    second.popup.$destroy()
    second.actionHandler.$destroy()
    expect(restoreEditor).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(other)
  })

  it('focuses a named heading outside the tab order', () => {
    preview = createPreview()
    const title = document.querySelector('[role="heading"]')
    expect(document.activeElement).toBe(title)
    expect(title?.getAttribute('aria-level')).toBe('1')
    expect(title).toHaveAccessibleName('image.png')
    expect(title?.textContent).toContain('image.png')
    expect(title?.getAttribute('tabindex')).toBe('-1')
  })

  it.each([
    { name: '', showIcon: false },
    { name: '   ', showIcon: false },
    { name: undefined, showIcon: true }
  ])('names an unnamed preview with filename $name and showIcon $showIcon', async ({ name, showIcon }) => {
    preview = createPreview({ name, showIcon })
    const title = document.querySelector('[role="heading"]')
    expect(document.activeElement).toBe(title)
    expect(title?.getAttribute('aria-level')).toBe('1')
    expect(title?.getAttribute('tabindex')).toBe('-1')
    expect(title?.querySelector('.wrapped-icon') !== null).toBe(showIcon)
    expect(title).toHaveAccessibleName(english.string.DocumentPreview)
    expect(title?.textContent).toContain(english.string.DocumentPreview)

    preview.popup.$set({ name: 'updated.png' })
    await preview.tick()
    expect(title).toHaveAccessibleName('updated.png')
    expect(title?.textContent).toContain('updated.png')
    expect(document.activeElement).toBe(title)

    preview.popup.$set({ name })
    await preview.tick()
    expect(title).toHaveAccessibleName(english.string.DocumentPreview)
    expect(title?.textContent).toContain(english.string.DocumentPreview)
    expect(document.activeElement).toBe(title)
  })

  it.each([
    {
      storage: 'front' as const,
      absentUrl: 'https://files.example/w/f?file=f&workspace=w',
      namedUrl: 'https://files.example/w/updated.png?file=f&workspace=w',
      emptyUrl: 'https://files.example/w/?file=f&workspace=w'
    },
    {
      storage: 'datalake' as const,
      absentUrl: 'https://files.example/blob/w/f',
      namedUrl: 'https://files.example/blob/w/f/updated.png',
      emptyUrl: 'https://files.example/blob/w/f/'
    }
  ])(
    'preserves absent and empty filenames through $storage storage',
    async ({ storage, absentUrl, namedUrl, emptyUrl }) => {
      preview = createPreview({ file: 'f', name: undefined, storage })
      await preview.finishPreviewType()
      const title = document.querySelector('[role="heading"]')

      function expectFilename (name: string | undefined, url: string): void {
        expect(preview.fileUrls.mock.calls).toEqual([
          ['w', 'f', name],
          ['w', 'f', name]
        ])
        expect(preview.fileUrls.mock.results.map((result) => result.value)).toEqual([url, url])
        const links = document.querySelectorAll('a.no-line')
        expect(links).toHaveLength(2)
        links.forEach((link) => {
          expect(link.getAttribute('href')).toBe(url)
          expect(link.getAttribute('download')).toBe(name ?? null)
        })
        expect(title).toHaveAccessibleName(name === undefined || name === '' ? english.string.DocumentPreview : name)
        expect(document.activeElement).toBe(title)
      }

      expectFilename(undefined, absentUrl)
      for (const { name, url } of [
        { name: 'updated.png', url: namedUrl },
        { name: undefined, url: absentUrl },
        { name: '', url: emptyUrl }
      ]) {
        preview.fileUrls.mockClear()
        preview.popup.$set({ name })
        await preview.tick()
        expectFilename(name, url)
      }
    }
  )
})
