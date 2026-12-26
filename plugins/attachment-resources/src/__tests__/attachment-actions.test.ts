/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Blob, Class, Doc, PersonId, Ref, Space } from '@hcengineering/core'
import { canPreviewFile } from '@hcengineering/presentation'
import { tick } from 'svelte'
import { showPopup } from '@hcengineering/ui'
import AttachmentActions from '../components/AttachmentActions.svelte'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn(), handleEvent: jest.fn() } }))
jest.mock('@hcengineering/attachment', () => ({ default: { class: { Drawing: 'Drawing' } } }))
jest.mock('@hcengineering/core', () => ({
  SortingOrder: { Descending: -1 },
  class: { Blob: 'Blob' },
  permission: { ForbidDeleteObject: 'ForbidDeleteObject' }
}))
jest.mock('@hcengineering/platform', () => ({
  getResource: jest.fn(),
  mergeIds: (_id: string, base: object, extra: object) => ({ ...base, ...extra }),
  setPlatformStatus: jest.fn(),
  unknownError: (error: unknown) => error
}))
jest.mock('@hcengineering/presentation', () => ({
  canPreviewFile: jest.fn(),
  getClient: jest.fn(),
  getFileUrl: (file: string) => `/files/${file}`,
  getPreviewAlignment: () => undefined,
  previewTypes: jest.requireActual('svelte/store').writable([]),
  default: { string: { Download: 'Download' } }
}))
jest.mock('@hcengineering/ui', () => ({
  IconMoreH: undefined,
  Menu: undefined,
  closeTooltip: jest.fn(),
  showPopup: jest.fn(),
  tooltip: () => ({})
}))
jest.mock('@hcengineering/view', () => ({
  default: { icon: {}, string: { Open: 'Open', MoreActions: 'MoreActions' } }
}))
jest.mock('@hcengineering/workbench', () => ({
  default: { class: { Widget: 'Widget' }, string: { OpenInSidebar: 'OpenInSidebar' } }
}))
jest.mock('../plugin', () => ({
  default: {
    string: {
      AddAttachmentToSaved: 'AddAttachmentToSaved',
      RemoveAttachmentFromSaved: 'RemoveAttachmentFromSaved',
      DeleteFile: 'DeleteFile'
    },
    actionImpl: {}
  }
}))
jest.mock('../components/AttachmentAction.svelte', () => ({
  default: jest.requireActual('./AttachmentActionStub.svelte').default
}))
jest.mock('../components/icons/FileDownload.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
}))

function attachment (type: string): Attachment {
  const name = type === 'image/tiff' ? 'unsupported.tiff' : 'image.png'
  return {
    _id: name as Ref<Attachment>,
    _class: 'Attachment' as Ref<Class<Attachment>>,
    name,
    file: name as Ref<Blob>,
    type,
    size: 0,
    space: 'space' as Ref<Space>,
    modifiedOn: 0,
    modifiedBy: 'user' as PersonId,
    createdOn: 0,
    createdBy: 'user' as PersonId,
    attachedTo: 'parent' as Ref<Doc>,
    attachedToClass: 'class' as Ref<Class<Doc>>,
    collection: 'attachments',
    lastModified: 0
  }
}

describe('attachment preview actions', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    jest.clearAllMocks()
  })

  it.each([
    { type: 'image/tiff', previewAvailable: false },
    { type: 'image/tiff', previewAvailable: true },
    { type: 'image/png', previewAvailable: true }
  ])('offers Open for $type when a viewer is available ($previewAvailable)', async ({ type, previewAvailable }) => {
    jest.mocked(canPreviewFile).mockResolvedValue(previewAvailable)
    const target = document.body.appendChild(document.createElement('div'))
    const actions = new AttachmentActions({ target, props: { attachment: attachment(type) } })
    await tick()
    await tick()

    expect(target.querySelector('[data-testid="action-Open"]') !== null).toBe(previewAvailable)
    target.querySelector<HTMLButtonElement>('[data-testid="action-MoreActions"]')?.click()
    const menuProps = jest.mocked(showPopup).mock.calls.at(-1)?.[1] as { actions: Array<{ label: string }> } | undefined
    expect(menuProps?.actions.some((action) => action.label === 'OpenInSidebar')).toBe(true)
    actions.$destroy()
  })
})
