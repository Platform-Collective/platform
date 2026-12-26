/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import core, { AccountRole, setCurrentAccount, type Account, type Doc } from '@hcengineering/core'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')
const view = resolve(presentation, '../../../plugins/view-resources/src')

interface Store<T> {
  set: (value: T) => void
  subscribe: (run: (value: T) => void) => () => void
}

const makeDoc = (id: string, space: string): Doc => ({ _id: id, _class: 'Document', space }) as unknown as Doc
const allowed = makeDoc('allowed', 'open-space')
const second = makeDoc('second', 'open-space')
const forbidden = makeDoc('forbidden', 'restricted-space')

const deleteAction = {
  _id: 'delete-document',
  action: 'run-delete',
  keyBinding: ['Meta + Backspace'],
  checkedShortcut: true,
  visibilityTester: 'can-delete',
  input: 'any',
  target: 'Document',
  context: { mode: ['context', 'browser'], group: 'remove' }
}
// A message is removed without a confirmation, so its shortcut must stay off.
const uncheckedAction = {
  ...deleteAction,
  _id: 'delete-message',
  action: 'run-unchecked',
  keyBinding: ['Backspace'],
  checkedShortcut: undefined
}

async function mount (): Promise<{
  target: HTMLElement
  remove: jest.Mock
  unchecked: jest.Mock
  focus: (doc?: Doc) => void
  select: (docs: Doc[]) => void
  holdCheck: () => () => void
  press: (element?: HTMLElement, init?: KeyboardEventInit) => Promise<void>
  settle: () => Promise<void>
  destroy: () => void
}> {
  const runtime = componentRuntime()
  const { writable } = runtime.evaluate(
    "export { writable } from 'svelte/store'",
    resolve(presentation, 'test-store.ts')
  ) as { writable: <T>(value: T) => Store<T> }
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const typedSpace = 'TypedSpace'
  const spaces = [
    { _id: 'open-space', _class: typedSpace, type: 'type', editor: [] },
    { _id: 'restricted-space', _class: typedSpace, type: 'type', editor: ['me'] }
  ]
  const role = { _id: 'editor', permissions: [core.permission.ForbidDeleteObject] }
  let gate: Promise<void> = Promise.resolve()
  const hierarchy = {
    isDerived: (a: string, b: string) => a === b || b === core.class.Doc || a === typedSpace,
    getClass: (_id: string) => ({ _id }),
    getClassOrInterface: (_id: string) => ({ _id }),
    as: (doc: Record<string, unknown>) => (doc.editor !== undefined ? doc : undefined),
    getAncestors: (_id: string) => [_id],
    getDescendants: () => [],
    isMixin: () => false,
    hasMixin: () => false
  }
  const client = {
    getHierarchy: () => hierarchy,
    getModel: () => ({
      findAllSync: (_class: string, query: { 'context.mode': string }) =>
        [deleteAction, uncheckedAction].filter((it) => it.context.mode.includes(query['context.mode'])),
      findOne: async () => ({ targetClass: 'mixin', $lookup: { roles: [role] } })
    }),
    findAll: async (_class: string, query: { _id: { $in: string[] } }) => {
      await gate
      return spaces.filter((space) => query._id.$in.includes(space._id))
    }
  }
  setCurrentAccount({ uuid: 'me', role: AccountRole.User } as unknown as Account)

  const contextStore = writable({ getLastContext: () => browserContext })
  const browserContext = { mode: 'browser' }
  const remove = jest.fn(async () => {})
  const unchecked = jest.fn(async () => {})
  runtime.modules.set('@hcengineering/core', jest.requireActual('@hcengineering/core'))
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } })
  runtime.modules.set('@hcengineering/ui', { Component: stub.default, panelstore: writable({}) })
  runtime.modules.set('@hcengineering/view', {})
  runtime.modules.set('@hcengineering/presentation', {
    addTxListener: jest.fn(),
    addRefreshListener: jest.fn(),
    contextStore,
    getClient: () => client,
    reduceCalls: <T> (run: T) => run
  })
  runtime.modules.set(resolve(view, 'plugin'), {
    default: { class: { Action: 'Action' }, mixin: { IgnoreActions: 'IgnoreActions' } }
  })
  runtime.modules.set(resolve(view, 'components/Menu.svelte'), stub)
  runtime.modules.set(resolve(view, 'utils'), {
    getObjectPreview: async () => undefined,
    restrictionStore: writable({ disableActions: false }),
    spaceSpace: writable(undefined)
  })
  const { canDeleteObject } = runtime.load(resolve(view, 'visibilityTester.ts'))
  const resources: Record<string, unknown> = {
    'run-delete': remove,
    'run-unchecked': unchecked,
    'can-delete': canDeleteObject
  }
  runtime.modules.set('@hcengineering/platform', { getResource: async (id: string) => resources[id] })

  const { focusStore, selectionStore } = runtime.load(resolve(view, 'selection.ts')) as {
    focusStore: Store<{ focus?: Doc }>
    selectionStore: Store<{ docs: Doc[] }>
  }
  const Handler = runtime.load(resolve(view, 'components/ActionHandler.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = new Handler({ target, props: { currentSpace: undefined } })
  const settle = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await runtime.tick()
  }
  await settle()
  return {
    target,
    remove,
    unchecked,
    settle,
    focus: (focus) => {
      focusStore.set({ focus })
    },
    select: (docs) => {
      selectionStore.set({ docs })
    },
    holdCheck: () => {
      let release = (): void => {}
      gate = new Promise((resolve) => {
        release = resolve
      })
      return release
    },
    press: async (element = document.body, init = { key: 'Backspace', metaKey: true }) => {
      await runtime.tick()
      element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
      await settle()
    },
    destroy: () => {
      component.$destroy()
      target.remove()
    }
  }
}

describe('Shortcut of an action with a visibility tester', () => {
  let app: Awaited<ReturnType<typeof mount>>

  beforeEach(async () => {
    app = await mount()
  })

  afterEach(() => {
    app.destroy()
  })

  it('runs for the focused object and for a selection the user may delete', async () => {
    app.focus(allowed)
    await app.press()
    expect(app.remove).toHaveBeenCalledTimes(1)
    expect(app.remove).toHaveBeenLastCalledWith([allowed], expect.anything(), expect.anything())

    app.select([allowed, second])
    await app.press()
    expect(app.remove).toHaveBeenCalledTimes(2)
    expect(app.remove).toHaveBeenLastCalledWith([allowed, second], expect.anything(), expect.anything())
  })

  it('does not run when a space forbids the deletion', async () => {
    app.focus(forbidden)
    await app.press()
    app.select([allowed, forbidden])
    await app.press()
    // The focused object is allowed, but the action would receive the selection.
    app.select([forbidden])
    app.focus(allowed)
    await app.press()
    expect(app.remove).not.toHaveBeenCalled()
  })

  it('does not run while the user edits text', async () => {
    app.focus(allowed)
    const input = document.createElement('input')
    const editor = document.createElement('div')
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    app.target.append(input, editor)
    await app.press(input)
    await app.press(editor)
    expect(app.remove).not.toHaveBeenCalled()
  })

  it.each([
    [
      'focus',
      () => {
        app.focus(second)
      }
    ],
    [
      'selection',
      () => {
        app.select([second])
      }
    ],
    [
      'active element',
      () => {
        const input = document.createElement('input')
        app.target.append(input)
        input.focus()
      }
    ]
  ])('does not run when the %s changes during the check', async (_name, change) => {
    app.focus(allowed)
    const release = app.holdCheck()
    await app.press()
    change()
    release()
    await app.settle()
    expect(app.remove).not.toHaveBeenCalled()
  })

  it('does not run when an object is added to the same selection array during the check', async () => {
    const selection = [allowed]
    app.select(selection)
    const release = app.holdCheck()
    await app.press()
    selection.push(second)
    app.select(selection)
    release()
    await app.settle()
    expect(app.remove).not.toHaveBeenCalled()
  })

  it('hands over the checked objects, not the live selection', async () => {
    const selection = [allowed]
    app.select(selection)
    await app.press()
    selection.push(second)
    expect(app.remove).toHaveBeenCalledTimes(1)
    expect(app.remove).toHaveBeenLastCalledWith([allowed], expect.anything(), expect.anything())
  })

  it('runs once when the key is held down or pressed again during the check', async () => {
    app.focus(allowed)
    const release = app.holdCheck()
    await app.press()
    await app.press(document.body, { key: 'Backspace', metaKey: true, repeat: true })
    await app.press()
    expect(app.remove).not.toHaveBeenCalled()
    release()
    await app.settle()
    expect(app.remove).toHaveBeenCalledTimes(1)
  })

  it('keeps the shortcut off for actions that do not enable it', async () => {
    app.focus(allowed)
    await app.press(document.body, { key: 'Backspace' })
    expect(app.unchecked).not.toHaveBeenCalled()
  })
})
