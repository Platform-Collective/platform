/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Blob, Ref } from '@hcengineering/core'
import { Analytics } from '@hcengineering/analytics'
import { canPreviewFile, previewTypes, type FilePreviewExtension } from '@hcengineering/presentation'
import { tick } from 'svelte'
import AttachmentPresenter from '../components/AttachmentPresenter.svelte'
import { openAttachmentInSidebar } from '../utils'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/contact', () => ({ default: { store: {} } }))
jest.mock('@hcengineering/core', () => ({}))
jest.mock('@hcengineering/platform', () => ({ getResource: async () => undefined }))
jest.mock('@hcengineering/presentation', () => ({
  canPreviewFile: jest.fn(),
  getBlobRef: async () => ({ src: '/test-file' }),
  previewTypes: jest.requireActual('svelte/store').writable([]),
  sizeToWidth: () => 100,
  default: { string: { Download: 'Download' } }
}))
jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('../components/AttachmentName.svelte').default
}))
jest.mock('../utils', () => ({
  getType: (type: string) => type,
  isAttachment: () => false,
  isSupportedImage: (type: string) => type === 'image/png',
  normalizeImageContentType: (type: string) => type,
  openAttachmentInSidebar: jest.fn(),
  showAttachmentPreviewPopup: jest.fn()
}))

function file (name: string, type: string): { file: Ref<Blob>, name: string, type: string, size: number } {
  return { file: name as Ref<Blob>, name, type, size: 0 }
}

beforeEach(() => {
  jest.resetAllMocks()
  previewTypes.set([])
})

async function render (): Promise<void> {
  await tick()
  await tick()
}

test('an old preview result cannot make a newer download-only attachment open in the sidebar', async () => {
  let finishOld: (available: boolean) => void = () => {}
  const oldResult = new Promise<boolean>((resolve) => {
    finishOld = resolve
  })
  jest.mocked(canPreviewFile).mockReturnValueOnce(oldResult)
  jest.mocked(canPreviewFile).mockResolvedValueOnce(false)
  const target = document.createElement('div')
  const presenter = new AttachmentPresenter({ target, props: { value: file('first.pdf', 'application/pdf') } })

  try {
    await render()
    presenter.$set({ value: file('second.txt', 'text/plain') })
    await render()
    finishOld(true)
    await render()

    const link = target.querySelector<HTMLAnchorElement>('.name a')
    expect(link?.download).toBe('second.txt')
    const click = new MouseEvent('click', { cancelable: true })
    link?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    expect(openAttachmentInSidebar).not.toHaveBeenCalled()
  } finally {
    presenter.$destroy()
  }
})

test('a same-MIME attachment refresh still opens the updated file in preview', async () => {
  jest.mocked(canPreviewFile).mockResolvedValueOnce(true)
  jest.mocked(canPreviewFile).mockReturnValueOnce(new Promise<boolean>(() => {}))
  const target = document.createElement('div')
  const presenter = new AttachmentPresenter({ target, props: { value: file('first.pdf', 'application/pdf') } })

  try {
    await render()
    const refreshed = file('second.pdf', 'application/pdf')
    presenter.$set({ value: refreshed })
    await render()

    const link = target.querySelector<HTMLAnchorElement>('.name a')
    expect(link?.download).toBe('second.pdf')
    const click = new MouseEvent('click', { cancelable: true })
    link?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(openAttachmentInSidebar).toHaveBeenLastCalledWith(refreshed)
    expect(canPreviewFile).toHaveBeenCalledTimes(1)
  } finally {
    presenter.$destroy()
  }
})

test('removing a preview extension refreshes availability for the current MIME type', async () => {
  const extension: FilePreviewExtension = {
    _id: 'pdf-viewer' as FilePreviewExtension['_id'],
    _class: 'preview-extension' as FilePreviewExtension['_class'],
    space: 'model' as FilePreviewExtension['space'],
    modifiedOn: 0,
    modifiedBy: 'test-user' as FilePreviewExtension['modifiedBy'],
    component: 'pdf-component' as FilePreviewExtension['component'],
    extension: 'file-preview' as FilePreviewExtension['extension'],
    contentType: 'application/pdf'
  }
  previewTypes.set([extension])
  jest.mocked(canPreviewFile).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const target = document.createElement('div')
  const presenter = new AttachmentPresenter({ target, props: { value: file('file.pdf', 'application/pdf') } })

  try {
    await render()
    const registry: FilePreviewExtension[] = []
    previewTypes.set(registry)
    await render()

    expect(canPreviewFile).toHaveBeenCalledTimes(2)
    expect(canPreviewFile).toHaveBeenLastCalledWith('application/pdf', registry)
    const link = target.querySelector<HTMLAnchorElement>('.name a')
    expect(link?.download).toBe('file.pdf')
    const click = new MouseEvent('click', { cancelable: true })
    link?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    expect(openAttachmentInSidebar).not.toHaveBeenCalled()
  } finally {
    presenter.$destroy()
  }
})

test('a failed preview lookup leaves download available and reports its cause', async () => {
  const handleError = jest.spyOn(Analytics, 'handleError')
  const cause = new Error('test preview failure')
  jest.mocked(canPreviewFile).mockRejectedValueOnce(cause)
  const target = document.createElement('div')
  const presenter = new AttachmentPresenter({ target, props: { value: file('file.pdf', 'application/pdf') } })

  try {
    await render()
    const link = target.querySelector<HTMLAnchorElement>('.name a')
    expect(link?.download).toBe('file.pdf')
    const click = new MouseEvent('click', { cancelable: true })
    link?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    expect(openAttachmentInSidebar).not.toHaveBeenCalled()
    expect(handleError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Attachment preview availability check failed', cause })
    )
  } finally {
    presenter.$destroy()
  }
})

test.each([
  ['click', { ctrlKey: true }],
  ['click', { metaKey: true }],
  ['mousedown', { button: 1 }]
] as const)('opens the attachment URL when %s starts on the icon', async (type, options) => {
  jest.mocked(canPreviewFile).mockResolvedValueOnce(true)
  const target = document.createElement('div')
  const presenter = new AttachmentPresenter({ target, props: { value: file('sample.pdf', 'application/pdf') } })
  const open = jest.spyOn(window, 'open').mockImplementation(() => null)

  try {
    await render()
    const icon = target.querySelector('a.no-line > .icon')
    if (icon === null) throw new Error('Missing attachment icon')
    const event = new MouseEvent(type, { ...options, bubbles: true, cancelable: true })
    icon.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith(new URL('/test-file', window.location.href).href, '_blank')
  } finally {
    open.mockRestore()
    presenter.$destroy()
  }
})
