/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Blob as PlatformBlob, Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import { draftsStore } from '@hcengineering/presentation'
import type { FileUploadCallbackParams, FileUploadOptions } from '@hcengineering/uploader'
import type { writable } from 'svelte/store'
import AttachmentStyledBox from '../components/AttachmentStyledBox.svelte'

interface Choice {
  answer: (accepted: boolean) => void
  close: jest.Mock
}

const mockFindAll = jest.fn(async () => [] as unknown[])
async function uploadInline (file: File): Promise<{ uuid: string, metadata: { sha256: string } }> {
  return {
    uuid: 'inline-' + ++mockId,
    metadata: { sha256: await mockDigest(file) }
  }
}
const mockInline = jest.fn(uploadInline)
let mockBeforeCompletion = async (_file: File): Promise<void> => {}
const mockChoices: Choice[] = []
const mockDeleteFile = jest.fn(async (_id: string) => {})
const mockAddCollection = jest.fn(async () => {})
const mockClient = { addCollection: mockAddCollection, findAll: mockFindAll }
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
      metadata: { sha256: await mockDigest(file) }
    }
    if (options.confirmFileUploaded !== undefined) {
      if (!(await options.confirmFileUploaded(params, new AbortController().signal))) await mockDeleteFile(params.uuid)
    } else {
      await options.onFileUploaded?.(params)
    }
  }
})
let mockId = 0

async function mockDigest (file: Blob): Promise<string> {
  const blobText = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(String(reader.result))
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read the test file'))
    }
    reader.readAsText(file)
  })
  const { createHash } = jest.requireActual<{
    createHash: (name: string) => { update: (data: string) => { digest: (encoding: 'hex') => string } }
  }>('node:crypto')
  return createHash('sha256').update(blobText).digest('hex')
}

const mockCompareDigest = jest.fn(mockDigest)

jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: { class: { Blob: 'Blob' } },
  generateId: () => 'attachment-' + ++mockId,
  toIdMap: () => new Map()
}))
jest.mock('@hcengineering/platform', () => ({
  setPlatformStatus: jest.fn(async () => {}),
  unknownError: jest.fn()
}))
jest.mock('@hcengineering/presentation', () => {
  const store = jest.requireActual<{ writable: typeof writable }>('svelte/store').writable<Record<string, unknown>>({})
  return {
    calculateContentSha256: (file: Blob) => mockCompareDigest(file),
    getClient: () => mockClient,
    uploadFile: async (file: File) => await mockInline(file),
    createQuery: () => ({ query: jest.fn(), unsubscribe: jest.fn() }),
    deleteFile: async (id: string) => {
      await mockDeleteFile(id)
    },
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
jest.mock('@hcengineering/analytics', () => ({}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/workbench', () => ({}))
jest.mock('../image', () => ({}))
jest.mock('../components/AttachmentPreviewPopup.svelte', () =>
  jest.requireActual('./fixtures/attachment-upload-editor.svelte')
)
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '' }))
jest.mock('@hcengineering/text-editor', () => ({ __esModule: true, default: { string: { Attach: 'Attach' } } }))
jest.mock('@hcengineering/text-editor-resources', () => ({
  AttachIcon: {},
  StyledTextBox: jest.requireActual('./fixtures/attachment-upload-editor.svelte').default
}))
jest.mock('@hcengineering/uploader', () => ({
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
    string: { Attachments: 'Attachments', FileAlreadyAttached: 'FileAlreadyAttached', AttachAnyway: 'AttachAnyway' }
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

beforeEach(() => {
  draftsStore.set({})
  jest.clearAllMocks()
  mockChoices.length = 0
  mockInline.mockReset().mockImplementation(uploadInline)
  mockFindAll.mockResolvedValue([])
  mockBeforeCompletion = async () => {}
})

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

test('disposes of a removed provisional attachment without trying to save it', async () => {
  const box = mountBox()
  try {
    await drop(box, [new File(['one'], 'removed.txt')])
    const [file] = attachmentsOf(box)
    await box.removeAttachmentById(file._id)
    await box.createAttachments()

    expect(attachmentsOf(box)).toEqual([])
    expect(mockDeleteFile).toHaveBeenCalledTimes(1)
    expect(mockDeleteFile).toHaveBeenCalledWith(file.file)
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

test('discards only the uploads that missed a deferred submission when the parent clears the draft', async () => {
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
    expect(mockDeleteFile).toHaveBeenCalledTimes(1)
    expect(mockDeleteFile).toHaveBeenCalledWith(late?.file)
    expect(mockDeleteFile).not.toHaveBeenCalledWith(submitted.file)
  } finally {
    box.$destroy()
  }
})

function inlineUpload (file: File): Promise<unknown> {
  const editors = document.querySelectorAll('[data-testid="attachment-editor"]')
  const editor = editors[editors.length - 1]
  return new Promise((resolve) => {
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
        .sort()
    ).toEqual(discard ? ['new.txt'] : ['late.txt', 'new.txt'])
    expect(mockDeleteFile).toHaveBeenCalledTimes(discard ? 2 : 1)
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

test.each([true, false])('compares a legacy attachment by content (match %s)', async (match) => {
  const initial = mountBox(true)
  await drop(initial, [new File(['one'], 'same.txt')])
  const [existing] = attachmentsOf(initial)
  initial.$destroy()
  const digest = await mockDigest(new File(['one'], 'same.txt'))
  draftsStore.set({ draft_attachments: { [existing._id]: { ...existing, metadata: {} } } })
  mockFindAll.mockResolvedValue([{ _id: existing.file, size: 3, etag: '"7692c3ad-3540-bb80-3c02-0b3aee66cd88"' }])
  expect(digest.startsWith('7692c3ad3540bb803c020b3aee66cd88')).toBe(true)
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
    expect(mockCompareDigest).not.toHaveBeenCalled()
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
