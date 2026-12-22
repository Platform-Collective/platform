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

const mockChoices: Choice[] = []
const mockDeleteFile = jest.fn(async (_id: string) => {})
const mockAddCollection = jest.fn(async () => {})
const mockSaveDraft = jest.fn((_key: string, _attachments: unknown): void => {})
const mockUploadFiles = jest.fn(async (files: File[], options: FileUploadOptions) => {
  for (const file of files) {
    const params: FileUploadCallbackParams = {
      uuid: ('blob-' + ++mockId) as Ref<PlatformBlob>,
      name: file.name,
      type: file.type,
      file,
      path: undefined,
      metadata: { sha256: await mockDigest(file) }
    }
    if (options.confirmFileUploaded !== undefined) {
      await options.confirmFileUploaded(params, new AbortController().signal)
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

jest.mock('@hcengineering/core', () => ({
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
    calculateContentSha256: mockDigest,
    getClient: () => ({ addCollection: mockAddCollection }),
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
