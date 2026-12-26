/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import { type Account, getDiffUpdate, setCurrentAccount, TxProcessor } from '@hcengineering/core'
import { type ComponentType, tick } from 'svelte'

import Profile from '../components/Profile.svelte'

interface Person {
  _id: string
  _class: string
  name: string
  avatarType: string
  avatar?: string | null
}

/** What the server and the storage hold */
let stored: Person[]
let files: Set<string>

let mockEmployee: Person
let mockUpload: () => Promise<{ uuid: string }>
let mockDone: () => Promise<void>
let mockOpenPicker: () => void
let mockPicker: {
  selectedAvatar?: string | null
  onSubmit: (type: string, avatar: string | null | undefined, props: object, file?: Blob) => void
}
let mockWrites: boolean

const mockClient = {
  // Like the platform client: a failed write is not thrown and the local document changes anyway
  diffUpdate: async (doc: Person, update: Partial<Person>) => {
    const changes = getDiffUpdate(doc as any, update as any)
    if (mockWrites) TxProcessor.applyUpdate(stored.find((it) => it._id === doc._id) as any, changes)
    TxProcessor.applyUpdate(doc as any, changes)
  }
}
const mockRemove = async (file: string): Promise<void> => {
  files.delete(file)
}

function mockStub (): any {
  return jest.requireActual('./fixtures/SettingsUiStub.svelte').default
}

function mockEditor (): any {
  return jest.requireActual('../../../contact-resources/src/components/EditableAvatar.svelte').default
}

jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { class: {}, string: {}, channelProvider: {} },
  AvatarType: { COLOR: 'color', IMAGE: 'image' },
  getFirstName: () => '',
  getLastName: () => ''
}))
jest.mock('../../../contact-resources/src/components/SelectAvatarPopup.svelte', () => ({}))
jest.mock('../../../contact-resources/src/components/Avatar.svelte', () => ({
  __esModule: true,
  default: class extends mockStub() {
    $on (_event: string, handler: () => void): () => void {
      mockOpenPicker = handler
      return () => {}
    }
  }
}))
jest.mock('@hcengineering/attachment', () => ({
  __esModule: true,
  default: { helper: { UploadFile: 'upload', DeleteFile: 'delete' } }
}))
jest.mock('@hcengineering/contact-resources', () => ({
  ChannelsEditor: mockStub(),
  // The real editor, but the test waits for the handler of the page
  EditableAvatar: class extends mockEditor() {
    $on (_event: string, handler: () => Promise<void>): () => void {
      mockDone = handler
      return () => {}
    }
  },
  get myEmployeeStore () {
    return jest.requireActual('svelte/store').readable(mockEmployee)
  }
}))
jest.mock('@hcengineering/login', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: async (id: string) => (id === 'upload' ? await Promise.resolve(mockUpload) : mockRemove)
}))
jest.mock('@hcengineering/presentation', () => ({
  AttributeEditor: mockStub(),
  createQuery: () => ({ query: () => {} }),
  getClient: () => mockClient,
  hasResource: () => false
}))
jest.mock('@hcengineering/rating', () => ({ __esModule: true, default: { class: {}, component: {} } }))
jest.mock('@hcengineering/ui', () => ({
  Breadcrumb: mockStub(),
  Button: mockStub(),
  EditBox: mockStub(),
  FocusHandler: mockStub(),
  Header: mockStub(),
  Scroller: mockStub(),
  createFocusManager: () => ({}),
  showPopup: (_component: unknown, props: typeof mockPicker) => {
    mockPicker = props
  }
}))
jest.mock('@hcengineering/workbench-resources', () => ({}))
jest.mock('../plugin', () => ({ __esModule: true, default: { icon: {}, string: {} } }))
jest.mock('../components/socialIds/SocialIdsEditor.svelte', () => ({ __esModule: true, default: mockStub() }))

const person = (_id: string, avatar: string): Person => ({
  _id,
  _class: 'person',
  name: 'Doe,Jane',
  avatarType: 'image',
  avatar
})

/** Opens the real profile page with the stored person and submits the avatar picker */
async function submit (type: string, props: object, file?: Blob): Promise<void> {
  mockEmployee = { ...stored[0] }
  const page = new (Profile as unknown as ComponentType)({ target: document.body })
  try {
    mockOpenPicker()
    // The picker drops the selected picture when it is cleared or when a new file is chosen
    mockPicker.onSubmit(type, undefined, props, file)
    await tick()
    await mockDone()
  } finally {
    page.$destroy()
  }
}

const selectNewPicture = async (): Promise<void> => {
  await submit('image', {}, new Blob(['new']))
}

beforeEach(() => {
  setCurrentAccount({ fullSocialIds: [] } as unknown as Account)
  stored = [person('me', 'old')]
  files = new Set(['old'])
  mockUpload = async () => {
    files.add('new')
    return { uuid: 'new' }
  }
  mockWrites = true
  jest.spyOn(console, 'log').mockImplementation(() => {})
  // The stub component does not declare every property
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

it('keeps a picture that another contact uses', async () => {
  stored.push(person('duplicate', 'old'))
  await selectNewPicture()
  expect(stored.map((it) => it.avatar)).toEqual(['new', 'old'])
  expect([...files]).toEqual(['old', 'new'])
})

it('keeps a picture that an open merge dialog selected before it was replaced', async () => {
  stored.push(person('target', 'other'))
  const selected = stored[0].avatar
  await selectNewPicture()
  stored[1].avatar = selected
  expect(files).toContain(stored[1].avatar)
})

it('keeps the picture when the upload fails', async () => {
  mockUpload = async () => {
    throw new Error('Upload failed')
  }
  await expect(selectNewPicture()).rejects.toThrow('Upload failed')
  expect([...files]).toEqual(['old'])
})

it('keeps the picture when the change is not stored', async () => {
  mockWrites = false
  await selectNewPicture()
  expect(stored[0].avatar).toBe('old')
  expect(files).toContain('old')
})

it.each(['color', 'gravatar'])('does not show a picture again that was replaced by %s', async (type) => {
  await submit(type, { color: 'red' })
  expect(stored[0]).toMatchObject({ avatarType: type, avatar: null })

  // Image is selected again, but no new file is chosen
  await submit('image', {})
  expect(stored[0].avatar).toBeNull()
  expect(files).toContain('old')
})
