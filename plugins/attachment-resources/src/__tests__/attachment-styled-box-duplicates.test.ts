/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Blob as PlatformBlob, Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import { setPlatformStatus, type IntlString } from '@hcengineering/platform'
import { draftsStore, type KeyedAttribute } from '@hcengineering/presentation'
import type { FileUploadCallbackParams, FileUploadOptions } from '@hcengineering/uploader'
import type { writable } from 'svelte/store'
import { tick } from 'svelte'
import AttachmentStyleBoxCollabEditor from '../components/AttachmentStyleBoxCollabEditor.svelte'
import AttachmentStyledBox from '../components/AttachmentStyledBox.svelte'
import { confirmAttachmentUpload } from '../utils'

const { webcrypto } = jest.requireActual<{ webcrypto: Crypto }>('node:crypto')

interface Choice {
  answer: (accepted: boolean) => void
  close: jest.Mock
}

const mockStoredFiles = new Map<string, Blob>()
const mockReadBytes = jest.fn(readBytes)
const originalFileBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer')
const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
async function uploadInline (file: File): Promise<{ uuid: string, metadata: Record<string, unknown> }> {
  const uuid = 'inline-' + ++mockId
  mockStoredFiles.set(uuid, file)
  return { uuid, metadata: {} }
}
const mockInline = jest.fn(uploadInline)
let mockBeforeCompletion = async (_file: File): Promise<void> => {}
const mockChoices: Choice[] = []
const mockDeleteFile = jest.fn(async (_id: string) => {})
const mockAddCollection = jest.fn(async (..._args: unknown[]) => {})
const mockClient = {
  addCollection: mockAddCollection,
  getHierarchy: () => ({ isDerived: () => false })
}
let mockExisting: Array<Pick<Attachment, 'file' | 'size'>> = []
const mockSaveDraft = jest.fn((_key: string, _attachments: unknown): void => {})
const mockUploadFiles = jest.fn(async (files: File[], options: FileUploadOptions) => {
  for (const file of files) {
    await mockBeforeCompletion(file)
    const params: FileUploadCallbackParams = {
      uuid: ('blob-' + ++mockId) as Ref<PlatformBlob>,
      name: file.name,
      type: file.type,
      file,
      path: undefined,
      metadata: {}
    }
    mockStoredFiles.set(params.uuid, file)
    if (options.confirmFileUploaded !== undefined) {
      if (!(await options.confirmFileUploaded(params, new AbortController().signal))) await mockDeleteFile(params.uuid)
    } else {
      await options.onFileUploaded?.(params)
    }
  }
})
let mockId = 0

async function readBytes (file: Blob): Promise<ArrayBuffer> {
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(reader.result as ArrayBuffer)
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read the test file'))
    }
    reader.readAsArrayBuffer(file)
  })
}

const mockFetch = jest.fn(async (id: string, _request: RequestInit) => {
  const file = mockStoredFiles.get(new URL(id).pathname.split('/').pop() ?? '')
  if (file === undefined) return { ok: false, body: null }
  const bytes = new Uint8Array(await readBytes(file))
  const chunks = [bytes.subarray(0, 1), bytes.subarray(1)]
  return {
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          const value = chunks.shift()
          return { done: value === undefined, value }
        },
        cancel: async () => {}
      })
    }
  }
})

jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: { class: { Space: 'space-class' } },
  generateId: () => 'attachment-' + ++mockId,
  toIdMap: () => new Map()
}))
jest.mock('@hcengineering/platform', () => ({
  getResource: async () => undefined,
  getMetadata: () => 'test-token',
  Severity: { WARNING: 'warning' },
  Status: jest.fn().mockImplementation((_severity, code) => ({ code })),
  plugin: (_id: string, value: unknown) => value,
  setPlatformStatus: jest.fn(async () => {}),
  unknownError: jest.fn()
}))
jest.mock('@hcengineering/presentation', () => {
  const store = jest.requireActual<{ writable: typeof writable }>('svelte/store').writable<Record<string, unknown>>({})
  return {
    __esModule: true,
    default: { metadata: { Token: 'Token' } },
    authorizationHeaders: jest.requireActual('@hcengineering/presentation/src/file-blob').authorizationHeaders,
    getClient: () => mockClient,
    getFileUrl: (id: string) => 'https://storage.example.test/files/' + id,
    uploadFile: async (
      file: File,
      _id: undefined,
      claim: (upload: Awaited<ReturnType<typeof uploadInline>>) => Promise<boolean>
    ) => {
      const upload = await mockInline(file)
      if (await claim(upload)) return upload
      await mockDeleteFile(upload.uuid)
      return undefined
    },
    createQuery: () => ({
      query: jest.fn((_class: string, _filter: unknown, update: (items: typeof mockExisting) => void) => {
        if (mockExisting.length > 0) update(mockExisting)
      }),
      unsubscribe: jest.fn()
    }),
    draftsStore: store,
    DraftController: {
      save: (key: string, attachments: unknown) => {
        mockSaveDraft(key, attachments)
        store.set({ [key]: attachments })
      },
      remove: () => {
        store.set({})
      }
    },
    MessageBox: jest.requireActual('./fixtures/attachment-upload-editor.svelte').default
  }
})
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleEvent: jest.fn() } }))
jest.mock('@hcengineering/attachment', () => ({
  __esModule: true,
  default: { class: { Attachment: 'Attachment' } },
  AttachmentsEvents: { FilesAttached: 'FilesAttached' }
}))
jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { component: { CollaborationUserAvatar: 'avatar' } }
}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/view-resources', () => ({ getCollaborationUser: jest.fn() }))
jest.mock('@hcengineering/workbench', () => ({}))
jest.mock('../image', () => ({}))
jest.mock('../components/AttachmentPreviewPopup.svelte', () =>
  jest.requireActual('./fixtures/attachment-upload-editor.svelte')
)
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '' }))
jest.mock('@hcengineering/text-editor', () => ({ __esModule: true, default: { string: { Attach: 'Attach' } } }))
jest.mock('@hcengineering/text-editor-resources', () => ({
  AttachIcon: {},
  CollaborativeAttributeBox: jest.requireActual('./fixtures/attachment-upload-editor.svelte').default,
  defaultRefActions: [],
  getModelRefActions: async () => [],
  StyledTextBox: jest.requireActual('./fixtures/attachment-upload-editor.svelte').default
}))
jest.mock('@hcengineering/uploader', () => ({
  getUploadHandlers: () => [],
  uploadFiles: async (files: File[], options: FileUploadOptions) => {
    await mockUploadFiles(files, options)
  }
}))
jest.mock('@hcengineering/ui', () => ({
  showPopup: (_component: unknown, _props: unknown, _anchor: unknown, answer: Choice['answer']) => {
    const choice = { answer, close: jest.fn() }
    mockChoices.push(choice)
    return choice
  }
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    class: { Attachment: 'Attachment' },
    string: {
      Attachments: 'Attachments',
      FileAlreadyAttached: 'FileAlreadyAttached',
      AttachAnyway: 'AttachAnyway',
      AttachmentComparisonUnavailable: 'AttachmentComparisonUnavailable'
    }
  }
}))
jest.mock('../components/AttachmentsGrid.svelte', () =>
  jest.requireActual('./fixtures/attachment-upload-editor.svelte')
)

function mountBox (shouldSaveDraft = false): AttachmentStyledBox {
  return new AttachmentStyledBox({
    target: document.body,
    props: {
      objectId: 'draft' as Ref<Doc>,
      _class: 'issue-class' as Ref<Class<Doc>>,
      space: 'space' as Ref<Space>,
      enableAttachments: false,
      shouldSaveDraft
    }
  })
}

function attachmentsOf (box: AttachmentStyledBox): Attachment[] {
  return box.getAttachments() as Attachment[]
}

async function drop (box: AttachmentStyledBox, files: File[]): Promise<void> {
  const event = new MouseEvent('drop') as DragEvent
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  await box.fileDrop(event)
}

async function waitForChoice (): Promise<Choice> {
  for (let turn = 0; turn < 30 && mockChoices.length === 0; turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
  }
  expect(mockChoices).toHaveLength(1)
  return mockChoices[0]
}

beforeAll(() => {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    configurable: true,
    value: async function (this: Blob) {
      return await mockReadBytes(this)
    }
  })
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: mockFetch })
})

afterAll(() => {
  if (originalFileBuffer === undefined) Reflect.deleteProperty(Blob.prototype, 'arrayBuffer')
  else Object.defineProperty(Blob.prototype, 'arrayBuffer', originalFileBuffer)
  if (originalFetch === undefined) Reflect.deleteProperty(globalThis, 'fetch')
  else Object.defineProperty(globalThis, 'fetch', originalFetch)
})

beforeEach(() => {
  draftsStore.set({})
  mockStoredFiles.clear()
  mockExisting = []
  jest.clearAllMocks()
  mockChoices.length = 0
  mockInline.mockReset().mockImplementation(uploadInline)
  mockBeforeCompletion = async () => {}
})

test.each([
  { content: 'one', warning: false, duplicate: true },
  { content: 'two', warning: false, duplicate: false },
  { content: 'one', warning: true, duplicate: false }
])(
  'checks saved issue file selection with $content bytes and unavailable storage $warning',
  async ({ content, warning, duplicate }) => {
    const blobId = 'saved-blob' as Ref<PlatformBlob>
    if (!warning) mockStoredFiles.set(blobId, new File(['one'], 'original.txt'))
    mockExisting = [{ file: blobId, size: 3 }]
    const descriptionLabel = 'description' as IntlString
    const description: KeyedAttribute['attr'] = {
      _id: 'description-attribute' as KeyedAttribute['attr']['_id'],
      _class: 'attribute-class' as KeyedAttribute['attr']['_class'],
      space: 'model-space' as Ref<Space>,
      modifiedOn: 0,
      modifiedBy: 'person' as Doc['modifiedBy'],
      name: 'description',
      attributeOf: 'issue-class' as KeyedAttribute['attr']['attributeOf'],
      label: descriptionLabel,
      type: {
        _class: 'markup-type' as KeyedAttribute['attr']['type']['_class'],
        label: descriptionLabel
      }
    }
    const target = document.createElement('div')
    document.body.append(target)
    const editor = new AttachmentStyleBoxCollabEditor({
      target,
      props: {
        object: {
          _id: 'issue-1' as Ref<Doc>,
          _class: 'issue-class' as Ref<Class<Doc>>,
          space: 'space' as Ref<Space>,
          modifiedOn: 0,
          modifiedBy: 'person' as Doc['modifiedBy']
        },
        identifier: 'TEST-1',
        key: { key: 'description', attr: description },
        placeholder: descriptionLabel
      }
    })
    try {
      await tick()
      const input = target.querySelector('input[type=file]')
      if (input === null) throw new Error('Saved issue file input is missing')
      const file = new File([content], 'renamed.txt')
      Object.defineProperty(input, 'files', { value: [file] })
      input.dispatchEvent(new Event('change'))
      if (duplicate) {
        const choice = await waitForChoice()
        expect(mockUploadFiles).not.toHaveBeenCalled()
        choice.answer(false)
      } else {
        for (let turn = 0; turn < 30 && mockAddCollection.mock.calls.length === 0; turn++) {
          await new Promise<void>((resolve) => setTimeout(resolve, 5))
        }
      }
      await tick()
      expect(mockFetch).toHaveBeenCalledWith(
        'https://storage.example.test/files/saved-blob',
        expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } })
      )
      expect(mockAddCollection).toHaveBeenCalledTimes(duplicate ? 0 : 1)
      if (warning) {
        expect(setPlatformStatus).toHaveBeenCalledWith({ code: 'AttachmentComparisonUnavailable' })
      } else {
        expect(setPlatformStatus).not.toHaveBeenCalled()
      }
    } finally {
      mockChoices[0]?.answer(false)
      editor.$destroy()
      target.remove()
    }
  }
)

test('asks about identical bytes under another name and accepts different bytes under the same name', async () => {
  const box = mountBox()
  try {
    await drop(box, [new File(['one'], 'same.txt'), new File(['two'], 'same.txt')])
    expect(mockChoices).toHaveLength(0)
    const pending = drop(box, [new File(['one'], 'renamed.txt')])
    try {
      const choice = await waitForChoice()
      choice.answer(false)
    } finally {
      mockChoices[0]?.answer(false)
      await pending
    }

    expect(attachmentsOf(box).map(({ name }) => name)).toEqual(['same.txt', 'same.txt'])
    expect(mockFetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } })
    )
    expect(mockFetch.mock.calls[0][1].credentials).not.toBe('include')
    expect(mockDeleteFile).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

test('closing a draft dismisses a pending duplicate choice and retains the original attachment', async () => {
  const box = mountBox(true)
  let destroyed = false
  try {
    await drop(box, [new File(['one'], 'original.txt')])
    const pending = drop(box, [new File(['one'], 'copy.txt')])
    try {
      const choice = await waitForChoice()
      box.$destroy()
      destroyed = true
      await pending
      choice.answer(true)
      expect(choice.close).toHaveBeenCalledTimes(1)
    } finally {
      mockChoices[0]?.answer(false)
      await pending
    }

    expect(mockUploadFiles).toHaveBeenCalledTimes(1)
    expect(mockSaveDraft).toHaveBeenCalledTimes(1)
    expect(mockDeleteFile).not.toHaveBeenCalled()
  } finally {
    if (!destroyed) box.$destroy()
  }
})

test.each(['comparison', 'transfer', 'transfer from a previous editor'])(
  'submits the selected file while its %s is in progress',
  async (phase) => {
    const reopened = phase === 'transfer from a previous editor'
    let box = mountBox(reopened)
    let started = (): void => {}
    let release = (): void => {}
    const reachedPhase = new Promise<void>((resolve) => {
      started = resolve
    })
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let comparisonAborted = false
    try {
      await drop(box, [new File(['one'], 'original.txt')])
      if (phase === 'comparison') {
        mockFetch.mockImplementationOnce(async (_id, request) => {
          request.signal?.addEventListener(
            'abort',
            () => {
              comparisonAborted = true
              release()
            },
            { once: true }
          )
          started()
          await blocked
          return { ok: false, body: null }
        })
      } else {
        mockBeforeCompletion = async () => {
          started()
          await blocked
        }
      }
      const pending = drop(box, [new File([phase === 'comparison' ? 'one' : 'different'], 'selected.txt')])
      try {
        await reachedPhase
        if (reopened) {
          box.$destroy()
          box = mountBox(true)
        }
        const submit = box.createAttachments()
        // Let the save continue until it is waiting for the selected file.
        await Promise.resolve()
        await Promise.resolve()
        release()
        await submit
        expect(mockAddCollection.mock.calls.map((call) => (call[5] as Attachment).name)).toEqual([
          'original.txt',
          'selected.txt'
        ])
        expect(comparisonAborted).toBe(phase === 'comparison')
        expect(mockChoices).toHaveLength(0)
      } finally {
        release()
        await pending
      }
    } finally {
      box.$destroy()
    }
  }
)

test('detaches a staged attachment and retains its file without trying to save it', async () => {
  const box = mountBox()
  try {
    await drop(box, [new File(['one'], 'removed.txt')])
    const [file] = attachmentsOf(box)
    await box.removeAttachmentById(file._id)
    await box.createAttachments()

    expect(attachmentsOf(box)).toEqual([])
    expect(mockDeleteFile).not.toHaveBeenCalled()
    expect(mockAddCollection).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

test('retains a late upload when the live editor saves during its transfer', async () => {
  const box = mountBox()
  let started = (): void => {}
  let release = (): void => {}
  const pendingSave = new Promise<void>((resolve) => {
    release = resolve
  })
  const saving = new Promise<void>((resolve) => {
    started = resolve
  })
  mockAddCollection.mockImplementationOnce(async () => {
    started()
    await pendingSave
  })
  try {
    await drop(box, [new File(['one'], 'existing.txt')])
    const save = box.createAttachments()
    await saving
    const late = drop(box, [new File(['two'], 'late.txt')])
    release()
    await save
    await late

    expect(attachmentsOf(box).map(({ name }) => name)).toEqual(['existing.txt', 'late.txt'])
    expect(mockDeleteFile).not.toHaveBeenCalled()
    await box.createAttachments()
    expect(mockAddCollection).toHaveBeenCalledTimes(2)
  } finally {
    release()
    box.$destroy()
  }
})

test('clears a submitted draft and retains files that were already staged', async () => {
  const box = mountBox(true)
  try {
    await drop(box, [new File(['one'], 'submitted.txt')])
    const [submitted] = attachmentsOf(box)
    const operations = { addCollection: mockAddCollection } as unknown as TxOperations
    await box.createAttachments(undefined, operations)
    await drop(box, [new File(['two'], 'late.txt')])
    const late = attachmentsOf(box).find(({ name }) => name === 'late.txt')

    box.removeDraft(false)

    expect(mockAddCollection).toHaveBeenCalledTimes(1)
    expect(late).toBeDefined()
    expect(mockAddCollection.mock.calls[0]).toContain(submitted._id)
    expect(mockDeleteFile).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

async function inlineUpload (file: File): Promise<unknown> {
  const editors = document.querySelectorAll('[data-testid="attachment-editor"]')
  const editor = editors[editors.length - 1]
  return await new Promise((resolve) => {
    editor.dispatchEvent(new CustomEvent('fixture-attach', { detail: { file, complete: resolve } }))
  })
}

test.each([
  ['inline', false],
  ['queue', false],
  ['inline', true],
  ['queue', true]
])('routes a late %s upload when the reopened draft is discarded: %s', async (kind, discard) => {
  const original = mountBox(true)
  await drop(original, [new File(['original'], 'original.txt')])
  let start = (): void => {}
  let release = (): void => {}
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const transfer = new Promise<void>((resolve) => {
    release = resolve
  })
  const pause = async (): Promise<void> => {
    start()
    await transfer
  }
  mockBeforeCompletion = async (file) => {
    if (file.name === 'late.txt') await pause()
  }
  if (kind === 'inline') {
    mockInline.mockImplementationOnce(async () => {
      await pause()
      return { uuid: 'late-inline', metadata: { sha256: 'digest' } }
    })
  }
  const file = new File(['late'], 'late.txt')
  const pending = kind === 'inline' ? inlineUpload(file) : drop(original, [file])
  await started
  original.$destroy()
  let reopened = mountBox(true)
  try {
    if (discard) {
      reopened.removeDraft(true)
      reopened.$destroy()
      reopened = mountBox(true)
    } else {
      await reopened.removeAttachmentById(attachmentsOf(reopened)[0]._id)
    }
    await drop(reopened, [new File(['new'], 'new.txt')])
    release()
    await pending

    expect(
      attachmentsOf(reopened)
        .map(({ name }) => name)
        .sort((a, b) => a.localeCompare(b))
    ).toEqual(discard ? ['new.txt'] : ['late.txt', 'new.txt'])
    expect(mockDeleteFile).toHaveBeenCalledTimes(discard ? 1 : 0)
  } finally {
    release()
    await pending
    reopened.$destroy()
  }
})

test.each(['inline', 'queue'])('disposes of a late %s upload after a transient box closes', async (kind) => {
  const box = mountBox()
  let start = (): void => {}
  let release = (): void => {}
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const transfer = new Promise<void>((resolve) => {
    release = resolve
  })
  const pause = async (): Promise<void> => {
    start()
    await transfer
  }
  mockBeforeCompletion = pause
  mockInline.mockImplementationOnce(async () => {
    await pause()
    return { uuid: 'late-inline', metadata: { sha256: 'digest' } }
  })
  const file = new File(['late'], 'late.txt')
  const pending = kind === 'inline' ? inlineUpload(file) : drop(box, [file])
  await started
  box.$destroy()
  release()
  await pending

  expect(mockSaveDraft).not.toHaveBeenCalled()
  expect(mockDeleteFile).toHaveBeenCalledTimes(1)
  if (kind === 'inline') expect(mockDeleteFile).toHaveBeenCalledWith('late-inline')
})

test.each([true, false])('compares a restored attachment by content (match %s)', async (match) => {
  const initial = mountBox(true)
  await drop(initial, [new File(['one'], 'same.txt')])
  initial.$destroy()
  const reopened = mountBox(true)
  try {
    const pending = drop(reopened, [new File([match ? 'one' : 'two'], match ? 'renamed.txt' : 'same.txt')])
    if (match) {
      try {
        const choice = await waitForChoice()
        choice.answer(false)
      } finally {
        mockChoices[0]?.answer(false)
        await pending
      }
    } else {
      await pending
      expect(mockChoices).toHaveLength(0)
    }
    expect(attachmentsOf(reopened)).toHaveLength(match ? 1 : 2)
  } finally {
    reopened.$destroy()
  }
})

test('keeps a late inline upload in the retained draft without an open editor', async () => {
  const box = mountBox(true)
  let start = (): void => {}
  let release = (): void => {}
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const transfer = new Promise<void>((resolve) => {
    release = resolve
  })
  mockInline.mockImplementationOnce(async () => {
    start()
    await transfer
    return { uuid: 'retained-inline', metadata: { sha256: 'digest' } }
  })

  const pending = inlineUpload(new File(['file'], 'retained.txt'))
  await started
  box.$destroy()
  release()
  await expect(pending).resolves.toBeUndefined()

  const reopened = mountBox(true)
  try {
    expect(attachmentsOf(reopened).map(({ file }) => file)).toEqual(['retained-inline'])
    expect(mockDeleteFile).not.toHaveBeenCalled()
  } finally {
    reopened.$destroy()
  }
})

test('uploads a file with no same-size candidate without reading a checksum', async () => {
  const box = mountBox()
  try {
    await drop(box, [new File(['one'], 'original.txt')])
    await drop(box, [new File(['longer'], 'other.txt')])

    expect(attachmentsOf(box)).toHaveLength(2)
    expect(mockReadBytes).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

test('keeps restored file content when discarding its draft', async () => {
  const original = mountBox(true)
  await drop(original, [new File(['one'], 'shared.txt')])
  const [shared] = attachmentsOf(original)
  original.$destroy()

  const reopened = mountBox(true)
  try {
    expect(attachmentsOf(reopened).map(({ file }) => file)).toEqual([shared.file])
    reopened.removeDraft(true)

    expect(mockDeleteFile).not.toHaveBeenCalled()
  } finally {
    reopened.$destroy()
  }
})

test('skips comparison for a same-size file above the byte cap', async () => {
  const box = mountBox()
  const chunk = new Uint8Array(1024 * 1024)
  const data = [...Array<Uint8Array<ArrayBuffer>>(32).fill(chunk), 'x']
  try {
    await drop(box, [new File(data, 'original.bin'), new File(data, 'copy.bin')])

    expect(attachmentsOf(box)).toHaveLength(2)
    expect(mockReadBytes).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

test('reads an unchanged pending attachment only once across duplicate comparisons', async () => {
  const size = 1024 * 1024
  const candidate = new File([new Uint8Array(size)], 'pending.bin')
  const first = new File([new Uint8Array(size).fill(1)], 'first.bin')
  const second = new File([new Uint8Array(size).fill(2)], 'second.bin')
  const signal = new AbortController().signal

  const previous = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle')
  Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: webcrypto.subtle })
  try {
    await expect(confirmAttachmentUpload(first, [], [candidate], signal)).resolves.toBe(true)
    await expect(confirmAttachmentUpload(second, [], [candidate], signal)).resolves.toBe(true)

    expect(setPlatformStatus).not.toHaveBeenCalled()
    expect(mockReadBytes.mock.calls.filter(([file]) => file === candidate)).toHaveLength(1)
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis.crypto, 'subtle')
    else Object.defineProperty(globalThis.crypto, 'subtle', previous)
  }
})
