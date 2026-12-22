/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { ComponentType } from 'svelte'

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
let mockSelect: () => Promise<Partial<Person>>
let mockDone: (() => Promise<void>) | undefined
let mockWrites: boolean
let mockReads: boolean

const mockClient = {
  getHierarchy: () => ({ isDerived: () => true }),
  // Like the platform client: a failed write is not thrown and the local document changes anyway
  diffUpdate: async (doc: Person, update: Partial<Person>) => {
    const changes = Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined))
    if (mockWrites) Object.assign(stored.find((it) => it._id === doc._id) as Person, changes)
    Object.assign(doc, changes)
  },
  findAllPage: async (_class: string, query: Partial<Person>) => {
    if (!mockReads) throw new Error('Offline')
    return { docs: stored.filter((it) => it.avatar === query.avatar) }
  }
}
const mockRemove = async (file: string): Promise<void> => {
  files.delete(file)
}

function mockStub (): any {
  return jest.requireActual('./fixtures/SettingsUiStub.svelte').default
}

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { class: { Contact: 'contact' }, string: {}, channelProvider: {} },
  AvatarType: { COLOR: 'color', IMAGE: 'image' },
  getFirstName: () => '',
  getLastName: () => ''
}))
jest.mock('../../../contact-resources/src/plugin', () => ({
  __esModule: true,
  default: { class: { Contact: 'contact' } }
}))
jest.mock('@hcengineering/contact-resources', () => ({
  ChannelsEditor: mockStub(),
  EditableAvatar: class extends mockStub() {
    createAvatar = async (): Promise<Partial<Person>> => await mockSelect()
    removeAvatar = mockRemove
    $on (_event: string, handler: () => Promise<void>): () => void {
      mockDone = handler
      return () => {}
    }
  },
  get myEmployeeStore () {
    return jest.requireActual('svelte/store').readable(mockEmployee)
  },
  // The real function, only its package is not loaded as a whole
  get replaceAvatar () {
    return jest.requireActual('../../../contact-resources/src/avatar').replaceAvatar
  }
}))
jest.mock('@hcengineering/core', () => ({
  getCurrentAccount: () => ({ fullSocialIds: [] }),
  AccountRole: {},
  SocialIdType: {}
}))
jest.mock('@hcengineering/login', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/platform', () => ({ __esModule: true, default: {} }))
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
  createFocusManager: () => ({})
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

/** Selects a new picture in the real profile page */
async function select (selection: () => Promise<Partial<Person>>): Promise<void> {
  mockSelect = selection
  const page = new (Profile as unknown as ComponentType)({ target: document.body })
  try {
    await mockDone?.()
  } finally {
    page.$destroy()
  }
}

const upload = async (): Promise<Partial<Person>> => {
  files.add('new')
  return { avatarType: 'image', avatar: 'new' }
}

beforeEach(() => {
  stored = [person('me', 'old')]
  files = new Set(['old'])
  mockEmployee = person('me', 'old')
  mockWrites = true
  mockReads = true
  jest.spyOn(console, 'log').mockImplementation(() => {})
  // The stub component does not declare every property
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

it('removes the previous picture when nobody uses it any more', async () => {
  await select(upload)
  expect(stored[0].avatar).toBe('new')
  expect([...files]).toEqual(['new'])
})

it('clears the reference before it removes a picture that is replaced by a color', async () => {
  await select(async () => ({ avatarType: 'color', avatar: undefined }))
  expect(stored[0]).toMatchObject({ avatarType: 'color', avatar: null })
  expect([...files]).toEqual([])
})

it('keeps a picture that another contact uses', async () => {
  stored.push(person('duplicate', 'old'))
  await select(upload)
  expect(stored.map((it) => it.avatar)).toEqual(['new', 'old'])
  expect([...files]).toEqual(['old', 'new'])
})

it('keeps the picture when the upload fails', async () => {
  const failed = select(async () => {
    throw new Error('Upload failed')
  })
  await expect(failed).rejects.toThrow('Upload failed')
  expect([...files]).toEqual(['old'])
})

it('keeps the picture when the change is not stored', async () => {
  mockWrites = false
  await select(upload)
  expect(stored[0].avatar).toBe('old')
  expect(files).toContain('old')
})

it('keeps the picture when its use cannot be checked', async () => {
  mockReads = false
  await select(upload)
  expect(files).toContain('old')
})
