/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Account, AccountRole, setCurrentAccount } from '@hcengineering/core'
import { type Editor } from '@tiptap/core'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import CollaborativeTextEditor from '../CollaborativeTextEditor.svelte'

const mockRefused = writable(false)
const mockOpened: unknown[][] = []
let mockGetSavedBoard: (id: string) => unknown = () => undefined

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/contact', () => ({ isDocCreatedByAccount: () => false }))
jest.mock('@hcengineering/presentation', () => ({
  accountRoleOverride: jest.requireActual('svelte/store').writable(undefined),
  canEditWithRole: () => true,
  effectiveAccountRole: (role: string) => role,
  getAttribute: () => undefined,
  getClient: () => ({}),
  getSpacePersonAccess: () => undefined
}))
jest.mock('@hcengineering/text', () => ({ markupToJSON: JSON.parse }))
jest.mock('@hcengineering/ui', () => ({
  Button: jest.requireActual('./mocks/ButtonMock.svelte').default,
  Label: jest.requireActual('./mocks/ButtonMock.svelte').default,
  Loading: jest.requireActual('./mocks/ButtonMock.svelte').default,
  ThrottledCaller: class {
    call (op: () => void): void {
      op()
    }
  },
  themeStore: jest.requireActual('svelte/store').writable({ language: 'en' })
}))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: { icon: {} } }))
jest.mock('../../provider/notices', () => ({ observeContentNotices: () => () => {} }))
jest.mock('../../provider/utils', () => ({
  createRemoteProvider: (...args: unknown[]) => {
    mockOpened.push(args)
    return {
      loaded: Promise.resolve(),
      awareness: { setLocalStateField: jest.fn() },
      saveRefused: mockRefused,
      destroy: jest.fn()
    }
  }
}))
jest.mock('../../command/deleteAttachment', () => ({}))
jest.mock('../../commands', () => ({ textEditorCommandHandler: jest.fn() }))
jest.mock('../../utils', () => ({}))
jest.mock('../editor/collaboration', () => ({}))
jest.mock('../extension/drawingBoard', () => ({}))
jest.mock('../extension/types', () => ({}))
jest.mock('../extensions', () => ({ inlineCommandsConfig: () => false }))
jest.mock('../../kits/editor-kit', () => ({
  getEditorKit: async (options: { drawingBoard: { getSavedBoard: typeof mockGetSavedBoard } }) => {
    mockGetSavedBoard = options.drawingBoard.getSavedBoard
    return jest.requireActual('@tiptap/starter-kit').default
  }
}))

async function settle (): Promise<void> {
  for (let i = 0; i < 25; i++) await tick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await tick()
}

it('stops accepting input when the server refuses changes, and keeps the text', async () => {
  setCurrentAccount({ role: AccountRole.User } as unknown as Account)
  const target = document.createElement('div')
  document.body.append(target)
  const component = new CollaborativeTextEditor({
    target,
    props: {
      object: { _id: 'doc', _class: 'class', space: 'space' },
      attribute: { key: 'content', attr: {} },
      user: { id: 'user', name: 'User', color: 0 },
      withSideMenu: false,
      withInlineCommands: false
    } as any
  })
  let editor: Editor | undefined
  component.$on('editor', (event: CustomEvent<Editor>) => {
    editor = event.detail
  })
  await settle()
  editor?.commands.insertContent('typed before')
  await settle()
  const field = target.querySelector('.ProseMirror')
  expect(field?.getAttribute('contenteditable')).toBe('true')

  mockRefused.set(true)
  await settle()
  expect(field?.getAttribute('contenteditable')).toBe('false')
  expect(field?.textContent).toBe('typed before')

  mockRefused.set(false)
  await settle()
  expect(field?.getAttribute('contenteditable')).toBe('true')

  mockGetSavedBoard('board')
  // The text asks before the page is left, a drawing board does not.
  expect(mockOpened.map(([, , , isText]) => isText)).toEqual([undefined, false])
  component.$destroy()
})
