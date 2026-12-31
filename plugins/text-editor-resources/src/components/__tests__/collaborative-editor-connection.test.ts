/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { COLLABORATOR_SESSION_EXPIRED } from '@hcengineering/collaborator-client'
import {
  type AnyAttribute,
  type Class,
  type Doc,
  type PersonId,
  type Ref,
  type Space,
  type Type
} from '@hcengineering/core'
import { type IntlString } from '@hcengineering/platform'
import { type KeyedAttribute } from '@hcengineering/presentation'
import { navigate } from '@hcengineering/ui'
import { logOut } from '@hcengineering/workbench'
import { MessageType } from '@hocuspocus/provider'
import { type Editor } from '@tiptap/core'
import { createEncoder, toUint8Array, writeVarString, writeVarUint } from 'lib0/encoding'
import { tick } from 'svelte'
import { writeSyncStep2 } from 'y-protocols/sync'
import { Doc as YDoc, XmlElement, XmlText } from 'yjs'
import CollaborativeTextEditor from '../CollaborativeTextEditor.svelte'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/highlight', () => ({ grammars: {} }))
jest.mock('@hcengineering/theme', () => ({
  themeStore: jest.requireActual('svelte/store').readable({}),
  getCurrentTheme: () => ({}),
  isThemeDark: () => false
}))
jest.mock('@hcengineering/contact', () => ({ isDocCreatedByAccount: () => false }))
jest.mock('@hcengineering/core', () => ({
  AccountRole: { User: 'USER' },
  generateId: () => 'editor-doc',
  getCurrentAccount: () => ({ role: 'USER' }),
  hasAccountRole: () => true,
  notEmpty: (value: unknown) => value != null,
  makeDocCollabId: (doc: Doc, field: string) => ({
    objectClass: doc._class,
    objectId: doc._id,
    objectAttr: field
  })
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: (key: string) =>
    ({ token: 'test-token', url: 'wss://collaborator.example', workspace: 'workspace' })[key],
  setPlatformStatus: jest.fn(),
  translate: async (key: string) => key,
  getResource: async () => undefined
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { Token: 'token', CollaboratorUrl: 'url', WorkspaceUuid: 'workspace' } },
  getAttribute: () => null,
  createQuery: () => ({ query: jest.fn() }),
  getClient: () => ({ getModel: () => ({ findAllSync: () => [] }) })
}))
jest.mock('@hcengineering/text-editor', () => ({
  __esModule: true,
  default: { class: {}, string: {} },
  textEditorId: 'text-editor',
  CollaborationIds: { Doc: 'test-doc-context', Provider: 'test-provider-context' }
}))
jest.mock('@hcengineering/ui', () => ({
  Button: jest.requireActual('./mocks/ButtonMock.svelte').default,
  Loading: jest.requireActual('./mocks/ButtonMock.svelte').default,
  navigate: jest.fn(),
  DebouncedCaller: class {
    call = jest.fn()
  },
  ThrottledCaller: class {
    call (callback: () => void): void {
      callback()
    }
  }
}))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: { icon: {} } }))
jest.mock('@hcengineering/workbench', () => ({ logOut: jest.fn(async () => {}) }))

jest.mock('../../commands', () => ({ textEditorCommandHandler: jest.fn() }))
jest.mock('../LinkPopup.svelte', () => ({}))
jest.mock('prosemirror-codemark/dist/codemark.css', () => ({}))
jest.mock('katex/dist/katex.min.css', () => ({}))
jest.mock('tippy.js/animations/shift-toward.css', () => ({}))
jest.mock('../extension/codeSnippets/MermaidPopup.svelte', () => ({}))
jest.mock('../DrawingBoardNodeView.svelte', () => ({}))
jest.mock('../DrawingBoardPopup.svelte', () => ({}))
jest.mock('../extensions', () => ({}))

const socketOpen = WebSocket.OPEN

class TestSocket extends EventTarget {
  readyState = socketOpen
  send = jest.fn()
  close = jest.fn()

  receive (type: MessageType, payload: (encoder: ReturnType<typeof createEncoder>) => void): void {
    const encoder = createEncoder()
    writeVarString(encoder, 'workspace|test-class|test-doc|content')
    writeVarUint(encoder, type)
    payload(encoder)
    this.dispatchEvent(new MessageEvent('message', { data: toUint8Array(encoder).buffer }))
  }
}

describe('collaborative editor connection', () => {
  const sockets: TestSocket[] = []
  let component: CollaborativeTextEditor | undefined
  let editor: Editor | undefined
  let serverDoc: YDoc
  let target: HTMLElement

  function sync (socket: TestSocket): void {
    socket.receive(MessageType.Sync, (encoder) => {
      writeSyncStep2(encoder, serverDoc)
    })
  }

  beforeEach(async () => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    sockets.length = 0
    jest.spyOn(globalThis, 'WebSocket').mockImplementation(() => {
      const socket = new TestSocket()
      sockets.push(socket)
      return socket as unknown as WebSocket
    })

    target = document.createElement('div')
    document.body.append(target)
    serverDoc = new YDoc()
    editor = undefined
    component = undefined
    const object: Doc = {
      _id: 'test-doc' as Ref<Doc>,
      _class: 'test-class' as Ref<Class<Doc>>,
      space: 'test-space' as Ref<Space>,
      modifiedBy: 'test-user' as PersonId,
      modifiedOn: 0
    }
    const label = 'test-description' as IntlString
    const attribute: KeyedAttribute = {
      key: 'content',
      attr: {
        ...object,
        _id: 'test-attribute' as Ref<AnyAttribute>,
        _class: 'test-attribute-class' as Ref<Class<AnyAttribute>>,
        attributeOf: object._class,
        label,
        name: 'content',
        type: { _class: 'test-type' as Ref<Class<Type<string>>>, label }
      }
    }
    component = new CollaborativeTextEditor({
      target,
      props: {
        object,
        attribute,
        user: { id: object.modifiedBy, name: 'Test User', color: 1 },
        placeholder: 'test-placeholder' as IntlString,
        withInlineCommands: false,
        withSideMenu: false
      }
    })
    component.$on('editor', (event: CustomEvent<Editor>) => {
      editor = event.detail
    })

    await jest.advanceTimersByTimeAsync(1)
    sockets[0].dispatchEvent(new Event('open'))
    sync(sockets[0])
    await jest.advanceTimersByTimeAsync(1)
    expect(target.querySelector('.tiptap')?.getAttribute('contenteditable')).toBe('true')
  })

  afterEach(() => {
    component?.$destroy()
    serverDoc.destroy()
    target.remove()
    jest.restoreAllMocks()
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it('blocks input on disconnect and resumes only after synchronization', async () => {
    editor?.commands.insertContent('before disconnect')
    sockets[0].dispatchEvent(new CloseEvent('close', { code: 1006 }))
    await tick()

    expect(target.querySelector('.tiptap')?.getAttribute('contenteditable')).toBe('false')
    editor?.commands.insertContent('offline input')
    expect(target.querySelector('.tiptap')?.textContent).toBe('before disconnect')

    await jest.advanceTimersByTimeAsync(1)
    sockets[1].dispatchEvent(new Event('open'))
    await tick()
    expect(target.querySelector('.tiptap')?.getAttribute('contenteditable')).toBe('false')

    sync(sockets[1])
    await tick()
    expect(target.querySelector('.tiptap')?.getAttribute('contenteditable')).toBe('true')
    expect(logOut).not.toHaveBeenCalled()
  })

  it.each([
    { command: 'undo', shiftKey: false, before: 'server text local edit', after: 'server text' },
    { command: 'redo', shiftKey: true, before: 'server text', after: 'server text local edit' }
  ] as const)('pauses $command until synchronization resumes', async ({ command, shiftKey, before, after }) => {
    if (editor === undefined) throw new Error('Editor did not mount')
    const instance = editor
    instance.view.setProps({ handleScrollToSelection: () => true })

    const shortcut = (): void => {
      instance.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey, bubbles: true, cancelable: true })
      )
    }

    const paragraph = new XmlElement('paragraph')
    const text = new XmlText()
    text.insert(0, 'server text')
    paragraph.insert(0, [text])
    serverDoc.getXmlFragment('content').insert(0, [paragraph])
    sync(sockets[0])
    expect(instance.getText()).toBe('server text')

    expect(instance.commands.insertContentAt(instance.state.doc.content.size - 1, ' local edit')).toBe(true)
    if (command === 'redo') expect(instance.commands.undo()).toBe(true)
    expect(instance.getText()).toBe(before)
    expect(instance.can()[command]()).toBe(true)

    sockets[0].dispatchEvent(new CloseEvent('close', { code: 1006 }))
    expect(instance.commands[command]()).toBe(false)
    expect(instance.getText()).toBe(before)
    expect(instance.can()[command]()).toBe(false)
    shortcut()
    expect(instance.getText()).toBe(before)

    await jest.advanceTimersByTimeAsync(1)
    sockets[1].dispatchEvent(new Event('open'))
    await tick()
    expect(instance.commands[command]()).toBe(false)
    expect(instance.getText()).toBe(before)

    sync(sockets[1])
    await tick()
    expect(instance.can()[command]()).toBe(true)
    shortcut()
    expect(instance.getText()).toBe(after)
  })

  it('locks the editor when reconnect is rejected and returns to login', async () => {
    sockets[0].dispatchEvent(new CloseEvent('close', { code: 1006 }))
    await jest.advanceTimersByTimeAsync(1)
    sockets[1].dispatchEvent(new Event('open'))
    sockets[1].receive(MessageType.Auth, (encoder) => {
      writeVarUint(encoder, 1)
      writeVarString(encoder, COLLABORATOR_SESSION_EXPIRED.reason)
    })
    await jest.advanceTimersByTimeAsync(1)

    expect(target.querySelector('.tiptap')?.getAttribute('contenteditable')).toBe('false')
    expect(logOut).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith({ path: ['login'] })
  })
})
