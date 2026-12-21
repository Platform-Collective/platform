/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Class, Doc, Ref, Space, WorkspaceUuid } from '@hcengineering/core'
import { EmptyMarkup } from '@hcengineering/text'
import { setMetadata } from '@hcengineering/platform'
import presentation, { type getFileStorage, setUploadGuard } from '@hcengineering/presentation'
import type { FileUploadCallbackParams } from '@hcengineering/uploader'
import { tick } from 'svelte'
import AttachmentRefInput from '../components/AttachmentRefInput.svelte'
import { inserted } from './inline-image-fixture'

// Share the real Svelte runtime between the composer, nested editor and test listeners.
jest.mock('svelte', () => jest.requireActual('svelte'))
jest.mock('@hcengineering/text', () => ({
  ...jest.requireActual('@hcengineering/text'),
  ...jest.requireActual('../../../../foundations/core/packages/text/src/kit')
}))
const mockAddCollection = jest.fn<
  Promise<void>,
  [Ref<Class<Attachment>>, Ref<Space>, Ref<Doc>, Ref<Class<Doc>>, string, Attachment, Ref<Attachment>]
>()
const mockQuery = jest.fn<
  undefined,
  [Ref<Class<Attachment>>, { attachedTo: Ref<Doc>, _id?: unknown }, (docs: Attachment[]) => void]
>()
const mockRemoveCollection = jest.fn<
  Promise<void>,
  [Ref<Class<Attachment>>, Ref<Space>, Ref<Attachment>, Ref<Doc>, Ref<Class<Doc>>, string]
>(async () => {})
const mockGetResource = jest.fn()

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: (...args: unknown[]) => mockGetResource(...args)
}))

jest.mock('../../../../packages/presentation/src/filetypes', () => ({ getFileMetadata: async () => ({}) }))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: jest.requireActual('../../../../packages/presentation/src/plugin').default,
  ...jest.requireActual('../../../../packages/presentation/src/file'),
  ...jest.requireActual('../../../../packages/presentation/src/image'),
  DraftController: class {
    save (): void {}
    remove (): void {}
  },
  draftsStore: jest.requireActual('svelte/store').writable({}),
  getClient: () => ({ addCollection: mockAddCollection, removeCollection: mockRemoveCollection }),
  getClientWithTxErrors: () => ({ addCollection: mockAddCollection, removeCollection: mockRemoveCollection }),
  createQuery: () => ({ query: mockQuery, unsubscribe: jest.fn() }),
  isLinkPreviewEnabled: () => false
}))
jest.mock('@hcengineering/text-editor-resources', () => ({
  ReferenceInput: jest.requireActual('../../../text-editor-resources/src/components/ReferenceInput.svelte').default
}))
jest.mock('../../../text-editor-resources/src/components/TextEditor.svelte', () =>
  jest.requireActual('./ComposerEditorStub.svelte')
)
jest.mock('../../../text-editor-resources/src/components/editor/actions', () => ({
  defaultRefActions: [],
  mentionRefAction: { order: 100, action: () => {} },
  emojiRefAction: { order: 200, action: () => {} },
  getModelRefActions: async () => []
}))
jest.mock('@hcengineering/ui', () => ({
  Loading: jest.requireActual('../../../../packages/presentation/src/__tests__/EmptyNode.svelte').default,
  Button: jest.requireActual('./ComposerButtonStub.svelte').default,
  deviceOptionsStore: jest.requireActual('svelte/store').writable({ size: 'large' }),
  checkAdaptiveMatching: () => false,
  registerFocus: () => ({ idx: 0 }),
  handler: (value: unknown, callback: (value: unknown, event: Event) => void) => (event: Event) => {
    callback(value, event)
  }
}))
jest.mock('@hcengineering/uploader', () => ({
  getUploadHandlers: () => [{ order: 1, label: 'external', icon: {}, handler: 'external' }]
}))
jest.mock('../components/AttachmentPresenter.svelte', () =>
  jest.requireActual('./AttachmentPresenterStub.svelte')
)

async function settle (): Promise<void> {
  for (let i = 0; i < 40; i++) await tick()
}

function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let settle: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: settle }
}

describe('comment composer file handling', () => {
  const revokeObjectURL = jest.fn()
  const uploadFile = jest.fn<Promise<void>, Parameters<ReturnType<typeof getFileStorage>['uploadFile']>>(async () => {})
  const storage: ReturnType<typeof getFileStorage> = {
    getFileUrl: jest.fn(),
    getCookiePath: jest.fn(),
    getFileMeta: jest.fn(),
    uploadFile,
    deleteFile: jest.fn(async () => {})
  }
  let target: HTMLDivElement
  let composer: AttachmentRefInput

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetResource.mockReset()
    uploadFile.mockImplementation(async () => {})
    mockAddCollection.mockReset().mockResolvedValue(undefined)
    mockRemoveCollection.mockReset().mockResolvedValue(undefined)
    inserted.length = 0
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'trace').mockImplementation(() => {})
    setMetadata(presentation.metadata.WorkspaceUuid, 'workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.Token, 'token')
    setMetadata(presentation.metadata.FileStorage, storage)
    URL.createObjectURL = jest.fn(() => 'blob:clipboard')
    URL.revokeObjectURL = revokeObjectURL
    // Model a browser decode/CSP error, including the non-Error event the browser supplies.
    jest.spyOn(globalThis, 'Image').mockImplementation(() => {
      const image = document.createElement('img')
      jest.spyOn(image, 'src', 'set').mockImplementation((src) => {
        image.setAttribute('src', src)
        queueMicrotask(() => image.dispatchEvent(new Event('error')))
      })
      return image
    })
    target = document.createElement('div')
    document.body.append(target)
    composer = new AttachmentRefInput({
      target,
      props: {
        objectId: 'issue' as Ref<Doc>,
        space: 'space' as Ref<Space>,
        _class: 'issue-class' as Ref<Class<Doc>>,
        inlineImages: true,
        skipAttachmentsPreload: true,
        showActions: false
      }
    })
  })

  afterEach(async () => {
    composer.$destroy()
    await settle()
    target.remove()
    jest.restoreAllMocks()
    setUploadGuard(undefined)
    setMetadata(presentation.metadata.WorkspaceUuid, undefined)
    setMetadata(presentation.metadata.Token, undefined)
    setMetadata(presentation.metadata.FileStorage, undefined)
  })

  function paste (files: File[]): void {
    const event = new Event('paste', { bubbles: true })
    Object.defineProperty(event, 'clipboardData', { value: { files } })
    target.querySelector('textarea')?.dispatchEvent(event)
  }

  function sendButton (): HTMLButtonElement {
    const button = target.querySelector<HTMLButtonElement>('.send-actions button:last-child')
    if (button === null) throw new Error('Missing send button')
    return button
  }

  function storedInline (objectId: string): Attachment {
    return {
      _id: 'stored' as Ref<Attachment>,
      _class: 'attachment-class' as Ref<Class<Attachment>>,
      collection: 'attachments',
      modifiedOn: 0,
      modifiedBy: '' as Attachment['modifiedBy'],
      space: 'space' as Ref<Space>,
      attachedTo: objectId as Ref<Doc>,
      attachedToClass: 'issue-class' as Ref<Class<Doc>>,
      name: 'stored.webp',
      file: 'stored-file' as Attachment['file'],
      type: 'image/webp',
      size: 1,
      lastModified: 1,
      metadata: { inlineImage: true }
    }
  }

  async function startExternalUpload (): Promise<(params: FileUploadCallbackParams) => Promise<void>> {
    let completion: ((params: FileUploadCallbackParams) => Promise<void>) | undefined
    mockGetResource.mockImplementation(async () => async (options: { onFileUploaded: typeof completion }) => {
      completion = options.onFileUploaded
    })
    composer.$set({ showActions: true })
    await settle()
    const action = target.querySelector<HTMLButtonElement>('.buttons-panel button')
    if (action === null) throw new Error('Missing external upload action')
    action.click()
    await settle()
    if (completion === undefined) throw new Error('Missing external upload callback')
    return completion
  }

  it('disables send and Enter and empties the draft after removing the only inline image', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    paste([new File(['image'], 'image.webp', { type: 'image/webp' })])
    await settle()
    expect(composer.isEmptyDraft()).toBe(false)
    expect(sendButton().disabled).toBe(false)

    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    editor.value = EmptyMarkup
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    expect({ disabled: sendButton().disabled, emptyDraft: composer.isEmptyDraft() }).toEqual({
      disabled: true,
      emptyDraft: true
    })
    sendButton().click()
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(message).not.toHaveBeenCalled()
  })

  it('sends remaining text with Enter and cleans up the removed inline record', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    paste([new File(['image'], 'image.webp', { type: 'image/webp' })])
    await settle()
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const text = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
    })
    editor.value = text
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(sendButton().disabled).toBe(false)
    expect(composer.isEmptyDraft()).toBe(false)
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(message.mock.calls[0]?.[0].detail).toEqual({ message: text, attachments: 0 })
    expect(mockAddCollection).not.toHaveBeenCalled()
    expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uploadFile.mock.calls[0][2])
  })

  it.each([false, true])('uploads ordinary files ten at a time (inlineImages=%s)', async (inlineImages) => {
    composer.$set({ inlineImages })
    await settle()
    const releases: Array<() => void> = []
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
    })
    paste(Array.from({ length: 12 }, (_, i) => new File(['file'], `${i}.txt`, { type: 'text/plain' })))
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(10)
    expect(sendButton().disabled).toBe(true)
    releases.splice(0).forEach((release) => {
      release()
    })
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(12)
    releases.splice(0).forEach((release) => {
      release()
    })
    await settle()
    expect(sendButton().disabled).toBe(false)
    expect(composer.isEmptyDraft()).toBe(false)
  })

  it('uploads images concurrently and inserts them in selection order despite reversed completion', async () => {
    const releases: Array<() => void> = []
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
    })
    const files = ['first', 'second', 'third'].map(
      (name) => new File(['image'], `${name}.webp`, { type: 'image/webp' })
    )
    const input = target.querySelector('input')
    if (input === null) throw new Error('Missing file input')
    Object.defineProperty(input, 'files', { value: files })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(3)
    releases[2]()
    releases[1]()
    await settle()
    expect(inserted).toEqual([])
    releases[0]()
    await settle()
    expect(inserted.map((markup) => JSON.parse(markup).attrs.alt)).toEqual(files.map((file) => file.name))
    expect(sendButton().disabled).toBe(false)
  })

  it.each([false, true])('lets descendant drop handlers run only without inlineImages (%s)', async (inlineImages) => {
    composer.$set({ inlineImages })
    await settle()
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const descendant = jest.fn((event: Event) => {
      event.stopPropagation()
    })
    editor.addEventListener('drop', descendant)
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', {
      value: { files: [new File(['image'], 'image.webp', { type: 'image/webp' })] }
    })
    editor.dispatchEvent(event)
    await settle()
    expect(descendant).toHaveBeenCalledTimes(inlineImages ? 0 : 1)
    expect(uploadFile).toHaveBeenCalledTimes(inlineImages ? 1 : 0)
    expect(inserted).toHaveLength(inlineImages ? 1 : 0)
  })

  it.each([false, true])('uploads header drops exactly once (inlineImages=%s)', async (inlineImages) => {
    composer.$set({ inlineImages })
    await settle()
    paste([new File(['file'], 'document.txt', { type: 'text/plain' })])
    await settle()
    uploadFile.mockClear()
    const header = target.querySelector('.header')
    if (header === null) throw new Error('Missing attachment header')
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', {
      value: { files: [new File(['image'], 'image.webp', { type: 'image/webp' })] }
    })
    header.dispatchEvent(event)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(inserted).toHaveLength(inlineImages ? 1 : 0)
  })

  it('does not intercept a text drop before the editor', async () => {
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const descendant = jest.fn()
    editor.addEventListener('drop', descendant)
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [] } })
    editor.dispatchEvent(event)
    await settle()
    expect(descendant).toHaveBeenCalledTimes(1)
    expect(uploadFile).not.toHaveBeenCalled()
  })

  it('continues ordered image insertion after an upload fails', async () => {
    uploadFile.mockRejectedValueOnce(new Error('Upload refused'))
    paste(['first', 'second'].map((name) => new File(['image'], `${name}.webp`, { type: 'image/webp' })))
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(inserted.map((markup) => JSON.parse(markup).attrs.alt)).toEqual(['second.webp'])
    expect(sendButton().disabled).toBe(false)
  })

  it.each(['image/heic', 'image/tiff', 'image/heic; charset=binary'])(
    'keeps %s as an ordinary attachment instead of an inline image',
    async (type) => {
      const update = jest.fn()
      composer.$on('update', update)
      paste([new File(['image'], 'IMG_0001.heic', { type })])
      await settle()
      expect(uploadFile).toHaveBeenCalledTimes(1)
      expect(inserted).toHaveLength(0)
      expect(update.mock.calls.at(-1)?.[0].detail.attachments).toBe(1)
      expect(composer.isEmptyDraft()).toBe(false)
    }
  )

  it('keeps the selection order of mixed inline images and attachments despite reversed completion', async () => {
    const releases: Array<() => void> = []
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
    })
    paste([
      new File(['file'], 'first.txt', { type: 'text/plain' }),
      new File(['image'], 'second.webp', { type: 'image/webp' })
    ])
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(2)
    releases[1]()
    await settle()
    expect(inserted).toEqual([])
    releases[0]()
    await settle()
    expect(inserted.map((markup) => JSON.parse(markup).attrs.alt)).toEqual(['second.webp'])
    expect(sendButton().disabled).toBe(false)
  })

  it('preserves record counters for inline images and ordinary attachments on update and send', async () => {
    const update = jest.fn()
    const message = jest.fn()
    composer.$on('update', update)
    composer.$on('message', message)
    paste([
      new File(['image'], 'image.webp', { type: 'image/webp' }),
      new File(['file'], 'file.txt', { type: 'text/plain' })
    ])
    await settle()
    expect(update.mock.calls.at(-1)?.[0].detail.attachments).toBe(2)
    expect(sendButton().disabled).toBe(false)
    sendButton().click()
    await settle()
    expect(message.mock.calls[0]?.[0].detail.attachments).toBe(2)
    expect(mockAddCollection.mock.calls.map((call) => call[5].file)).toEqual(
      uploadFile.mock.calls.map((call) => call[2])
    )
  })

  it('deletes both unreconciled uploads when an edit is cancelled during reversed upload completion', async () => {
    const releases: Array<() => void> = []
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
    })
    paste(['first', 'second'].map((name) => new File(['image'], `${name}.webp`, { type: 'image/webp' })))
    await settle()
    expect(releases).toHaveLength(2)

    releases[1]()
    await settle()
    composer.$destroy()
    releases[0]()
    await settle()

    expect(inserted).toEqual([])
    expect(storage.deleteFile).toHaveBeenCalledTimes(2)
    for (const [, , id] of uploadFile.mock.calls) {
      expect(storage.deleteFile).toHaveBeenCalledWith(expect.any(String), 'workspace', id)
    }
  })

  it('retains the markup after an attachment fails to save and retries only that attachment', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    paste(['first', 'second'].map((name) => new File(['image'], `${name}.webp`, { type: 'image/webp' })))
    await settle()
    mockAddCollection.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save failed'))
    sendButton().click()
    await settle()

    expect(mockAddCollection).toHaveBeenCalledTimes(2)
    expect(message).not.toHaveBeenCalled()
    expect(composer.isEmptyDraft()).toBe(false)
    expect(sendButton().disabled).toBe(false)

    sendButton().click()
    await settle()
    expect(mockAddCollection).toHaveBeenCalledTimes(3)
    expect(message).toHaveBeenCalledTimes(1)
    expect(message.mock.calls[0][0].detail.attachments).toBe(2)
  })

  it('allows typing while a pre-submit upload is pending', async () => {
    const upload = deferred<undefined>()
    uploadFile.mockImplementationOnce(async () => {
      await upload.promise
    })
    paste([new File(['image'], 'image.webp', { type: 'image/webp' })])
    await settle()
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const text = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'new' }] }]
    })

    editor.value = text
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    expect({ disabled: editor.disabled, value: editor.value, sendDisabled: sendButton().disabled }).toEqual({
      disabled: false,
      value: text,
      sendDisabled: true
    })
    upload.resolve(undefined)
    await settle()
  })

  it('freezes typing and image paste while an edit is being persisted', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    paste([new File(['image'], 'first.webp', { type: 'image/webp' })])
    await settle()
    const save = deferred<undefined>()
    mockAddCollection.mockImplementationOnce(async () => {
      await save.promise
    })
    sendButton().click()
    await settle()
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const original = editor.value

    const disabled = editor.disabled
    paste([new File(['image'], 'second.webp', { type: 'image/webp' })])
    editor.value = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'new' }] }]
    })
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const valueWhileSaving = editor.value
    save.resolve(undefined)
    await settle()

    expect({
      disabled,
      uploads: uploadFile.mock.calls.length,
      saves: mockAddCollection.mock.calls.length,
      valueWhileSaving
    }).toEqual({ disabled: true, uploads: 1, saves: 1, valueWhileSaving: original })
    expect(message).toHaveBeenCalledTimes(1)
    expect(message.mock.calls[0][0].detail.attachments).toBe(1)
  })

  it.each(['drop', 'file input'] as const)('rejects %s while an edit is being persisted', async (source) => {
    const message = jest.fn()
    composer.$on('message', message)
    paste([new File(['image'], 'first.webp', { type: 'image/webp' })])
    await settle()
    const save = deferred<undefined>()
    mockAddCollection.mockImplementationOnce(async () => {
      await save.promise
    })
    sendButton().click()
    await settle()
    const second = new File(['image'], 'second.webp', { type: 'image/webp' })

    if (source === 'drop') {
      const event = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { files: [second] } })
      target.querySelector('textarea')?.dispatchEvent(event)
    } else {
      const input = target.querySelector('input')
      if (input === null) throw new Error('Missing file input')
      Object.defineProperty(input, 'files', { value: [second] })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    await settle()
    save.resolve(undefined)
    await settle()

    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(mockAddCollection).toHaveBeenCalledTimes(1)
    expect(message.mock.calls[0][0].detail.attachments).toBe(1)
  })

  it('cleans up an upload completing during programmatic persistence without inserting it', async () => {
    paste([new File(['image'], 'first.webp', { type: 'image/webp' })])
    await settle()
    const upload = deferred<undefined>()
    uploadFile.mockImplementationOnce(async () => {
      await upload.promise
    })
    paste([new File(['image'], 'second.webp', { type: 'image/webp' })])
    await settle()
    const save = deferred<undefined>()
    mockAddCollection.mockImplementationOnce(async () => {
      await save.promise
    })

    const saving = composer.createAttachments()
    await settle()
    upload.resolve(undefined)
    await settle()

    expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uploadFile.mock.calls[1][2])
    expect(inserted.map((markup) => JSON.parse(markup).attrs.alt)).toEqual(['first.webp'])
    save.resolve(undefined)
    await saving
  })

  it('does not release the parent loading lock after dispatch', async () => {
    composer.$set({ inlineImages: false })
    paste([new File(['file'], 'file.txt', { type: 'text/plain' })])
    await settle()
    const edit = deferred<undefined>()
    const message = jest.fn(() => {
      composer.$set({ loading: true })
      void edit.promise.then(() => {
        composer.$set({ loading: false })
      })
    })
    composer.$on('message', message)

    sendButton().click()
    await settle()
    const disabled = sendButton().disabled
    sendButton().click()
    await settle()

    expect(disabled).toBe(true)
    expect(message).toHaveBeenCalledTimes(1)
    edit.resolve(undefined)
    await settle()
    expect(sendButton().disabled).toBe(false)
  })

  it('keeps the unsaved attachment after a live refresh during a partial save', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    composer.$set({ skipAttachmentsPreload: false, objectId: 'live-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    refresh([])
    await settle()

    paste(['first', 'second'].map((name) => new File(['image'], name + '.webp', { type: 'image/webp' })))
    await settle()
    mockAddCollection.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save failed'))
    sendButton().click()
    await settle()
    expect(mockAddCollection).toHaveBeenCalledTimes(2)
    expect(message).not.toHaveBeenCalled()

    const first = mockAddCollection.mock.calls[0][5]
    const second = mockAddCollection.mock.calls[1][5]
    refresh([first])
    await settle()
    sendButton().click()
    await settle()

    expect(mockAddCollection).toHaveBeenCalledTimes(3)
    expect(mockAddCollection.mock.calls[2][6]).toBe(second._id)
    expect(message.mock.calls[0]?.[0].detail.attachments).toBe(2)
  })

  it('retains stored ownership for a staged removal across a live refresh', async () => {
    composer.$set({ skipAttachmentsPreload: false, objectId: 'owned-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    const stored = storedInline('owned-issue')
    refresh([stored])
    paste([new File(['image'], 'new.webp', { type: 'image/webp' })])
    await settle()

    mockAddCollection.mockRejectedValueOnce(new Error('Save failed'))
    sendButton().click()
    await settle()
    refresh([])
    await settle()
    sendButton().click()
    await settle()

    expect(mockRemoveCollection).toHaveBeenCalledWith(
      stored._class,
      stored.space,
      stored._id,
      stored.attachedTo,
      stored.attachedToClass,
      'attachments'
    )
    expect(storage.deleteFile).not.toHaveBeenCalledWith(expect.any(String), 'workspace', stored.file)
  })

  it('finishes non-inline saves when the caller unmounts during persistence', async () => {
    composer.$set({ inlineImages: false })
    let finishFirst: (() => void) | undefined
    mockAddCollection.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishFirst = resolve
      })
    })
    paste(['first', 'second'].map((name) => new File(['file'], name + '.txt', { type: 'text/plain' })))
    await settle()

    const saving = composer.createAttachments()
    await settle()
    composer.$destroy()
    finishFirst?.()
    await saving

    expect(mockAddCollection).toHaveBeenCalledTimes(2)
  })

  it('dispatches an edit before awaiting a stored attachment removal', async () => {
    composer.$set({ skipAttachmentsPreload: false, objectId: 'dispatched-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    const stored = storedInline('dispatched-issue')
    refresh([stored])
    paste([new File(['image'], 'new.webp', { type: 'image/webp' })])
    await settle()
    const removal = deferred<undefined>()
    mockRemoveCollection.mockImplementationOnce(async () => {
      await removal.promise
    })
    const message = jest.fn()
    composer.$on('message', message)

    sendButton().click()
    await settle()

    expect(message).toHaveBeenCalledTimes(1)
    expect(mockRemoveCollection).toHaveBeenCalledTimes(1)
    const created = mockAddCollection.mock.calls[0][5]
    composer.$destroy()
    removal.resolve(undefined)
    await settle()
    expect(mockRemoveCollection.mock.calls.filter((call) => call[2] === created._id)).toHaveLength(0)
  })

  it.each([false, true])('waits for edit confirmation before removal (accepted=%s)', async (accepted) => {
    const confirmation = deferred<boolean>()
    const props = { confirmMessage: async () => await confirmation.promise, skipAttachmentsPreload: false }
    composer.$set({ ...props, objectId: 'edit-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    refresh([storedInline('edit-issue')])
    paste([new File(['image'], 'new.webp', { type: 'image/webp' })])
    await settle()
    const submitted = jest.fn()
    composer.$on('message', submitted)

    sendButton().click()
    await settle()
    const deletesBeforeConfirmation = mockRemoveCollection.mock.calls.length
    confirmation.resolve(accepted)
    await settle()

    expect(deletesBeforeConfirmation).toBe(0)
    expect(mockRemoveCollection).toHaveBeenCalledTimes(accepted ? 1 : 0)
    expect(submitted).toHaveBeenCalledTimes(accepted ? 1 : 0)
    if (!accepted) expect(sendButton().disabled).toBe(false)
  })

  it('blocks chip removal while awaiting message confirmation and allows it after a failed save', async () => {
    const confirmation = deferred<boolean>()
    const props = { confirmMessage: async () => await confirmation.promise, skipAttachmentsPreload: false }
    composer.$set({ ...props, objectId: 'chip-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    refresh([{ ...storedInline('chip-issue'), metadata: undefined }])
    await settle()
    const chip = target.querySelector<HTMLButtonElement>('.remove-attachment')
    if (chip === null) throw new Error('Missing attachment chip')

    sendButton().click()
    await settle()
    const disabled = chip.disabled
    // Deliver an already queued remove event even though the control is now disabled.
    chip.dispatchEvent(new MouseEvent('click'))
    await settle()
    const retained = !composer.isEmptyDraft()
    confirmation.resolve(false)
    await settle()

    expect({ disabled, retained }).toEqual({ disabled: true, retained: true })
    expect(chip.disabled).toBe(false)
    chip.click()
    await settle()
    expect(composer.isEmptyDraft()).toBe(true)
  })

  it('uses the original record ownership after the sender switches draft IDs', async () => {
    composer.$set({ skipAttachmentsPreload: false, objectId: 'create-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    const stored = storedInline('create-issue')
    refresh([stored])
    paste([new File(['image'], 'new.webp', { type: 'image/webp' })])
    await settle()
    composer.$on('message', () => {
      composer.$set({ skipAttachmentsPreload: true, objectId: 'next-issue' as Ref<Doc> })
    })

    sendButton().click()
    await settle()

    expect(mockRemoveCollection.mock.calls.map((call) => call[2])).toEqual([stored._id])
    expect(storage.deleteFile).not.toHaveBeenCalled()
  })

  it('retries only failed attachment removals after the draft ID resets', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    composer.$set({ skipAttachmentsPreload: false, objectId: 'retry-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    const first = storedInline('retry-issue')
    const second = {
      ...first,
      _id: 'stored-second' as Ref<Attachment>,
      file: 'stored-second-file' as Attachment['file']
    }
    refresh([first, second])
    await settle()
    mockRemoveCollection.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Delete failed'))

    await composer.createAttachments()
    composer.$set({ skipAttachmentsPreload: true, objectId: 'next-issue' as Ref<Doc> })
    await settle()
    await composer.createAttachments()

    expect(mockRemoveCollection.mock.calls.filter((call) => call[2] === first._id)).toHaveLength(1)
    expect(mockRemoveCollection.mock.calls.filter((call) => call[2] === second._id)).toHaveLength(2)
  })

  it('cleans up a newly saved inline attachment when destroyed during removal cleanup', async () => {
    composer.$set({ skipAttachmentsPreload: false, objectId: 'disposed-issue' as Ref<Doc> })
    await settle()
    const refresh = mockQuery.mock.calls.find(([, filter]) => filter._id === undefined)?.[2]
    if (refresh === undefined) throw new Error('Missing attachment subscription')
    const stored = storedInline('disposed-issue')
    refresh([stored])
    paste([new File(['image'], 'new.webp', { type: 'image/webp' })])
    await settle()
    let finishRemoval: (() => void) | undefined
    mockRemoveCollection.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishRemoval = resolve
      })
    })

    const saving = composer.createAttachments()
    await settle()
    expect(mockRemoveCollection).toHaveBeenCalledTimes(1)
    composer.$destroy()
    finishRemoval?.()
    await saving

    const created = mockAddCollection.mock.calls[0][5]
    expect(mockRemoveCollection).toHaveBeenCalledWith(
      created._class,
      created.space,
      created._id,
      created.attachedTo,
      created.attachedToClass,
      'attachments'
    )
  })

  it.each(['destroy', 'removeDraft'] as const)('keeps the upload context for %s after insertion', async (action) => {
    paste([new File(['file'], 'file.txt', { type: 'text/plain' })])
    await settle()
    const uuid = uploadFile.mock.calls[0][2]
    setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.Token, 'other-token')

    if (action === 'destroy') composer.$destroy()
    else composer.removeDraft(true)
    await settle()

    expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uuid)
  })

  it('keeps the upload context when an inserted inline image is removed', async () => {
    paste([new File(['image'], 'image.webp', { type: 'image/webp' })])
    await settle()
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    editor.value = EmptyMarkup
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const uuid = uploadFile.mock.calls[0][2]
    setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.Token, 'other-token')

    await composer.createAttachments()

    expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uuid)
  })

  it.each(['destroy', 'object change', 'workspace change'] as const)(
    'cleans up an external upload after %s',
    async (scenario) => {
      const complete = await startExternalUpload()
      const update = jest.fn()
      composer.$on('update', update)
      const uuid = `external-${scenario}` as Attachment['file']
      if (scenario === 'destroy') {
        composer.$destroy()
      } else if (scenario === 'object change') {
        composer.$set({ objectId: 'other-issue' as Ref<Doc> })
      } else {
        setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
        setMetadata(presentation.metadata.Token, 'other-token')
      }

      await complete({
        uuid,
        name: 'external.txt',
        type: 'text/plain',
        file: new File(['file'], 'external.txt'),
        path: undefined,
        metadata: {}
      })

      expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uuid)
      expect(update).not.toHaveBeenCalled()
    }
  )

  it('deletes an upload in its original workspace after a workspace switch', async () => {
    let finishUpload: (() => void) | undefined
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        finishUpload = resolve
      })
    })
    paste([new File(['image'], 'image.webp', { type: 'image/webp' })])
    await settle()

    setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    finishUpload?.()
    await settle()

    expect(storage.deleteFile).toHaveBeenCalledWith(expect.any(String), 'workspace', uploadFile.mock.calls[0][2])
    expect(inserted).toEqual([])
  })

  it('pins a queued upload and its cleanup to the selection workspace and token', async () => {
    const releases: Array<() => void> = []
    uploadFile.mockImplementation(async () => {
      await new Promise<void>((resolve) => releases.push(resolve))
    })
    paste(Array.from({ length: 11 }, (_, i) => new File(['file'], `${i}.txt`, { type: 'text/plain' })))
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(10)

    composer.$set({ objectId: 'other-issue' as Ref<Doc> })
    setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.Token, 'other-token')
    releases.shift()?.()
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(11)
    releases.splice(0).forEach((release) => {
      release()
    })
    for (let i = 0; i < 5 && (storage.deleteFile as jest.Mock).mock.calls.length < 11; i++) {
      await settle()
    }

    for (const call of uploadFile.mock.calls) {
      expect(call.slice(0, 2)).toEqual(['token', 'workspace'])
    }
    expect(storage.deleteFile).toHaveBeenCalledTimes(11)
    for (const call of (storage.deleteFile as jest.Mock).mock.calls) {
      expect(call.slice(0, 2)).toEqual(['token', 'workspace'])
    }
  })

  it('pins an upload context across an asynchronous upload guard', async () => {
    const guard = deferred<undefined>()
    setUploadGuard(async () => {
      await guard.promise
    })
    paste([new File(['file'], 'file.txt', { type: 'text/plain' })])
    await settle()
    expect(uploadFile).not.toHaveBeenCalled()

    setMetadata(presentation.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.Token, 'other-token')
    guard.resolve(undefined)
    await settle()

    expect(uploadFile).toHaveBeenCalledWith('token', 'workspace', expect.any(String), expect.any(File))
    expect(storage.deleteFile).toHaveBeenCalledWith('token', 'workspace', uploadFile.mock.calls[0][2])
  })

  it('saves an unsaved inline image restored after a failed save', async () => {
    const message = jest.fn()
    composer.$on('message', message)
    paste(['first', 'second', 'third'].map((name) => new File(['image'], name + '.webp', { type: 'image/webp' })))
    await settle()
    mockAddCollection.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save failed'))
    sendButton().click()
    await settle()
    const second = mockAddCollection.mock.calls[1][5]
    const editor = target.querySelector('textarea')
    if (editor === null) throw new Error('Missing editor')
    const withoutSecond = JSON.stringify({
      type: 'doc',
      content: [JSON.parse(inserted[0]), JSON.parse(inserted[2])]
    })
    editor.value = withoutSecond
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    mockAddCollection.mockRejectedValueOnce(new Error('Save failed again'))
    sendButton().click()
    await settle()

    const restored = JSON.stringify({
      type: 'doc',
      content: inserted.map((markup) => JSON.parse(markup))
    })
    editor.value = restored
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    sendButton().click()
    await settle()

    expect(mockAddCollection.mock.calls.filter((call) => call[6] === second._id)).toHaveLength(2)
    expect(message).toHaveBeenCalledTimes(1)
    expect(message.mock.calls[0][0].detail.attachments).toBe(3)
  })

  it.each(['image/webp', 'image/png'])(
    'uploads and inserts %s when clipboard dimensions cannot be decoded',
    async (type) => {
      const bytes = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='),
        (char) => char.charCodeAt(0)
      )
      const file = new File([bytes], 'image.png', { type })
      // jsdom File lacks arrayBuffer; browsers provide it. Keep real PNG chunk parsing.
      Object.defineProperty(file, 'arrayBuffer', {
        value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      })
      const event = new Event('paste', { bubbles: true })
      Object.defineProperty(event, 'clipboardData', { value: { files: [file] } })
      target.querySelector('textarea')?.dispatchEvent(event)
      await settle()

      expect(uploadFile).toHaveBeenCalledTimes(1)
      expect(inserted).toHaveLength(1)
      const node = JSON.parse(inserted[0])
      expect(node.type).toBe('image')
      expect(node.attrs['file-id']).toBe(uploadFile.mock.calls[0][2])
      expect(node.attrs.alt).toBe('image.png')
      expect(node.attrs.width).toBeUndefined()
      expect(target.querySelector('textarea')?.disabled).toBe(false)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:clipboard')
    }
  )
})
