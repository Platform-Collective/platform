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

const mockClient = {
  // Like the platform client: a failed write is not thrown and the local document changes anyway
  diffUpdate: async (doc: Person, update: Partial<Person>) => {
    const changes = Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined))
    if (mockWrites) Object.assign(stored.find((it) => it._id === doc._id) as Person, changes)
    Object.assign(doc, changes)
  }
}
const mockRemove = async (file: string): Promise<void> => {
  files.delete(file)
}

function mockStub (): any {
  return jest.requireActual('./fixtures/SettingsUiStub.svelte').default
}

jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { class: {}, string: {}, channelProvider: {} },
  getFirstName: () => '',
  getLastName: () => ''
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
  jest.spyOn(console, 'log').mockImplementation(() => {})
  // The stub component does not declare every property
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

it('keeps a picture that another contact uses', async () => {
  stored.push(person('duplicate', 'old'))
  await select(upload)
  expect(stored.map((it) => it.avatar)).toEqual(['new', 'old'])
  expect([...files]).toEqual(['old', 'new'])
})

it('keeps a picture that an open merge dialog selected before it was replaced', async () => {
  stored.push(person('target', 'other'))
  const selected = stored[0].avatar
  await select(upload)
  stored[1].avatar = selected
  expect(files).toContain(stored[1].avatar)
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
