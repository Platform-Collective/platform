/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import AttachmentPreviewPopup from '../components/AttachmentPreviewPopup.svelte'
import { attachment } from './attachment-fixture'

const mockHandleError = jest.fn()
const mockClient = {
  findAll: jest.fn(),
  createDoc: jest.fn().mockResolvedValue('new'),
  findOne: jest.fn().mockResolvedValue({ _id: 'new' })
}

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: (error: Error) => mockHandleError(error) } }))
jest.mock('@hcengineering/attachment', () => ({ default: { class: { Drawing: 'Drawing' } } }))
jest.mock('@hcengineering/core', () => ({
  default: { class: { Blob: 'Blob' } },
  generateId: () => 'title',
  SortingOrder: { Descending: -1 }
}))
jest.mock('@hcengineering/platform', () => ({ getEmbeddedLabel: (value: string) => value }))
jest.mock('@hcengineering/ui', () => ({
  modalStore: jest.requireActual('svelte/store').writable([]),
  Modal: jest.requireActual('./DrawingControlsStub.svelte').default,
  Button: jest.requireActual('./DrawingControlsStub.svelte').default,
  ButtonIcon: jest.requireActual('./DrawingControlsStub.svelte').default,
  IconNavNext: 'Next',
  IconNavPrev: 'Previous',
  IconScribble: 'Edit',
  IconHistory: 'History',
  IconClose: 'Close',
  IconMaximize: 'Expand',
  tooltip: () => ({})
}))
jest.mock('../utils', () => ({
  isAttachment: () => true,
  getType: () => 'image',
  normalizeImageContentType: (type: string) => type
}))
jest.mock('@hcengineering/presentation', () => ({
  get FilePreviewPopup () {
    return jest.requireActual('../../../../packages/presentation/src/components/FilePreviewPopup.svelte').default
  },
  ComponentExtensions: jest.requireActual('./AttachmentMediaStub.svelte').default,
  getClient: () => mockClient
}))
jest.mock('../../../../packages/presentation/src/plugin', () => ({ default: { string: {}, extension: {} } }))
jest.mock('../../../../packages/presentation/src/components/FilePreview.svelte', () => ({
  default: jest.requireActual('./DrawingPreviewStub.svelte').default
}))
jest.mock('../../../../packages/presentation/src/components/ActionContext.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
}))
jest.mock('../../../../packages/presentation/src/components/DownloadFileButton.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
}))
jest.mock('../../../../packages/presentation/src/components/FileTypeIcon.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
}))
jest.mock('../../../../packages/presentation/src/components/ObjectPopup.svelte', () => ({}))

const images = ['A', 'B', 'C'].map((file) => attachment(file, 'image/png', file + '-space'))

function button (label: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find((element) => element.textContent === label)
}

async function settle (): Promise<void> {
  // The client request, popup handler and Svelte flush each queue microtasks.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('attachment drawing isolation', () => {
  let popup: AttachmentPreviewPopup
  let rejectLoad: (error: Error) => void

  beforeEach(async () => {
    jest.clearAllMocks()
    mockClient.findAll
      .mockReset()
      .mockResolvedValueOnce([{ content: 'drawing A' }])
      .mockImplementationOnce(
        async () =>
          await new Promise((resolve, reject) => {
            rejectLoad = reject
          })
      )
      .mockResolvedValueOnce([{ content: 'drawing C' }])
    popup = new AttachmentPreviewPopup({ target: document.body, props: { value: images[0], images } })
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('drawing A')
    expect(button('Edit')?.disabled).toBe(false)
  })

  afterEach(() => {
    popup?.$destroy()
  })

  it('removes the previous drawing while the next file is loading', async () => {
    button('Next')?.click()
    await settle()
    expect(document.querySelector('output')?.dataset.file).toBe('B')
    expect(document.querySelector('output')?.textContent).toBe('')
    expect(button('History')).toBeUndefined()
    expect(button('Edit')?.disabled).toBe(true)
  })

  it('keeps editing disabled after failure and restores it for a successful selection', async () => {
    button('Next')?.click()
    await settle()
    const error = new Error('B unavailable')
    rejectLoad(error)
    await settle()
    expect(mockHandleError).toHaveBeenCalledWith(error)
    expect(button('Edit')?.disabled).toBe(true)
    expect(button('History')).toBeUndefined()
    expect(document.querySelector('output')?.textContent).toBe('')
    button('Next')?.click()
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('drawing C')
    expect(button('Edit')?.disabled).toBe(false)
    expect(mockClient.createDoc).not.toHaveBeenCalled()
  })

  it('waits for the pending save before loading drawings when returning to the same image', async () => {
    let finishSave: (id: string) => void = () => {}
    mockClient.createDoc.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishSave = resolve
      })
    )
    mockClient.findAll.mockReset().mockResolvedValue([{ content: 'drawing A' }])
    const savedDrawing = { _id: 'new', content: 'saved drawing A' }
    mockClient.findOne.mockResolvedValueOnce(savedDrawing)

    button('Edit')?.click()
    await settle()
    button('Modify')?.click()
    button('Edit')?.click()
    await settle()
    expect(mockClient.createDoc).toHaveBeenCalledTimes(1)
    button('Next')?.click()
    await settle()
    expect(document.querySelector('output')?.dataset.file).toBe('B')
    expect(button('Edit')?.disabled).toBe(false)
    button('Previous')?.click()
    await settle()
    expect(document.querySelector('output')?.dataset.file).toBe('A')
    expect(button('Edit')?.disabled).toBe(true)

    mockClient.findAll.mockResolvedValueOnce([savedDrawing])
    finishSave('new')
    await settle()
    expect(document.querySelector('output')?.textContent).toBe(savedDrawing.content)
    expect(button('Edit')?.disabled).toBe(false)
  })

  it('flushes pending edits to their original file on an external selection change', async () => {
    button('Edit')?.click()
    await settle()
    const modify = button('Modify')
    expect(modify).toBeDefined()
    modify?.click()
    button('Next')?.click()
    await settle()
    expect(document.querySelector('output')?.dataset.file).toBe('A')
    popup.$set({ value: images[1], imageIndex: 1 })
    await settle()
    const editor = button('Modify')
    popup.$destroy()
    await settle()
    expect(mockClient.createDoc).toHaveBeenCalledTimes(1)
    expect(mockClient.createDoc).toHaveBeenCalledWith('Drawing', 'A-space', {
      parent: 'A',
      parentClass: 'Blob',
      content: 'A'
    })
    expect(editor).toBeUndefined()
  })
})
