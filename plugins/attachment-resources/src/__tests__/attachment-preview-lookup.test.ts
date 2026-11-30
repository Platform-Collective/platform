/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Blob, Ref } from '@hcengineering/core'
import { canPreviewFile } from '@hcengineering/presentation'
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
  previewTypes: jest.requireActual('svelte/store').readable([]),
  sizeToWidth: () => 100,
  default: { string: { Download: 'Download' } }
}))
jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('../components/AttachmentName.svelte').default
}))
jest.mock('../utils', () => ({
  getType: (type: string) => type,
  isAttachment: () => false,
  openAttachmentInSidebar: jest.fn(),
  showAttachmentPreviewPopup: jest.fn()
}))

function file (name: string, type: string): { file: Ref<Blob>, name: string, type: string, size: number } {
  return { file: name as Ref<Blob>, name, type, size: 0 }
}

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
