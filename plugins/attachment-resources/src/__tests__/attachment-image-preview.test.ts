/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { BlobType, Doc, WithLookup } from '@hcengineering/core'
import { drawing, type CommandUid, type DrawingProps } from '@hcengineering/presentation'
import { showPopup, type Action } from '@hcengineering/ui'
import { ActionHandler, focusStore, ListSelectionProvider, previewDocument } from '@hcengineering/view-resources'
import { get } from 'svelte/store'
import { tick } from 'svelte'
import AttachmentList from '../components/AttachmentList.svelte'
import AttachmentsGrid from '../components/AttachmentsGrid.svelte'
import { showAttachmentPreviewPopup } from '../utils'
import { attachment } from './attachment-fixture'

const mockFindDrawings = jest.fn().mockResolvedValue([])

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn(), handleEvent: jest.fn() } }))
jest.mock('@hcengineering/attachment', () => ({ default: { class: { Drawing: 'Drawing' } } }))
jest.mock('@hcengineering/contact', () => ({ default: { store: { Permissions: 'Permissions' } } }))
jest.mock('@hcengineering/core', () => ({
  generateId: () => 'title',
  SortingOrder: { Descending: -1 },
  class: { Blob: 'Blob' },
  permission: { ForbidDeleteObject: 'ForbidDeleteObject' }
}))
jest.mock('@hcengineering/platform', () => ({
  getEmbeddedLabel: (value: string) => value,
  getResource: async (action: unknown) => (typeof action === 'function' ? action : undefined),
  setPlatformStatus: async () => {},
  unknownError: (error: unknown) => error,
  mergeIds: (_id: string, base: object, extra: object) => ({ ...base, ...extra })
}))
jest.mock('@hcengineering/presentation', () => ({
  drawing: jest.requireActual('../../../../packages/presentation/src/drawing').drawing,
  addTxListener: jest.fn(),
  contextStore: jest.requireActual('svelte/store').writable({ getLastContext: () => ({ mode: 'browser' }) }),
  reduceCalls: () => jest.fn(),
  get FilePreviewPopup () {
    return jest.requireActual('../../../../packages/presentation/src/components/FilePreviewPopup.svelte').default
  },
  ComponentExtensions: jest.requireActual('./AttachmentMediaStub.svelte').default,
  Image: jest.requireActual('../../../../packages/presentation/src/components/Image.svelte').default,
  canPreviewFile: async (type: string) => type !== 'image/tiff',
  getBlobRef: async (file: string) => ({ src: `/files/${file}` }),
  getClient: () => ({ findAll: mockFindDrawings }),
  getFileUrl: (file: string) => `/files/${file}`,
  getJsonOrEmpty: async () => undefined,
  getPreviewAlignment: () => undefined,
  previewTypes: jest.requireActual('svelte/store').writable([]),
  sizeToWidth: () => 100,
  default: { string: { Delete: 'Delete', Download: 'Download' } }
}))
jest.mock('../../../../packages/presentation/src/preview', () => ({
  getBlobRef: async (blob: string) => ({ src: `/files/${blob}/preview` })
}))
jest.mock('@hcengineering/theme', () => ({ ThemeVariant: { Dark: 'theme-dark' } }))
jest.mock('@hcengineering/ui', () => ({
  modalStore: jest.requireActual('svelte/store').writable([]),
  panelstore: jest.requireActual('svelte/store').writable(),
  Modal: jest.requireActual('./DrawingControlsStub.svelte').default,
  Button: jest.requireActual('./DrawingControlsStub.svelte').default,
  ButtonIcon: jest.requireActual('./DrawingControlsStub.svelte').default,
  Image: jest.requireActual('../../../../packages/ui/src/components/Image.svelte').default,
  Blurhash: jest.requireActual('./AttachmentMediaStub.svelte').default,
  IconNavNext: 'Next',
  IconNavPrev: 'Previous',
  IconScribble: 'Edit',
  IconHistory: 'History',
  IconClose: 'Close',
  IconMaximize: 'Expand',
  Label: jest.requireActual('./AttachmentMediaStub.svelte').default,
  Loading: jest.requireActual('./AttachmentMediaStub.svelte').default,
  Scroller: jest.requireActual('./AttachmentMediaStub.svelte').default,
  Spinner: jest.requireActual('./AttachmentMediaStub.svelte').default,
  closeTooltip: jest.fn(),
  showPopup: jest.fn(),
  tooltip: () => ({})
}))
jest.mock('@hcengineering/view', () => ({
  default: { icon: {}, string: { Open: 'Open', MoreActions: 'MoreActions' } }
}))
jest.mock('@hcengineering/view-resources', () => ({
  ...jest.requireActual('../../../view-resources/src/selection'),
  ActionHandler: jest.requireActual('../../../view-resources/src/components/ActionHandler.svelte').default
}))
jest.mock('../../../view-resources/src/utils', () => ({
  restrictionStore: jest.requireActual('svelte/store').writable({ disableActions: false })
}))
jest.mock('../../../view-resources/src/actions', () => ({
  getSelection: () => [],
  getContextActionsSync: () =>
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((key) => ({
      keyBinding: [key],
      action: () => {
        const offset = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1
        const direction = key === 'ArrowUp' || key === 'ArrowDown' ? 'vertical' : 'horizontal'
        get(focusStore).provider?.select?.(offset, undefined, direction)
      }
    }))
}))
jest.mock('@hcengineering/workbench', () => ({
  default: { class: { Widget: 'Widget' }, string: { OpenInSidebar: 'OpenInSidebar' } }
}))
jest.mock('../components/AttachmentAction.svelte', () => ({
  default: jest.requireActual('./AttachmentActionStub.svelte').default
}))
jest.mock('../components/AttachmentVideoPreview.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
}))
jest.mock('../components/AudioPlayer.svelte', () => ({
  default: jest.requireActual('./AttachmentMediaStub.svelte').default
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

function title (): string | undefined {
  return document.querySelector('.wrapped-title')?.textContent?.trim()
}

function control (label: string): HTMLButtonElement | undefined {
  const buttons = document.querySelectorAll<HTMLButtonElement>('.hulyModal-container button')
  return Array.from(buttons).find((el) => el.textContent === label)
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

async function openFromMenu (image: Element): Promise<void> {
  image.querySelector<HTMLButtonElement>('[data-testid="action-MoreActions"]')?.click()
  const menu = jest.mocked(showPopup).mock.calls.at(-1)?.[1] as { actions: Action[] }
  const open = menu.actions.find(({ label }) => label === ('Open' as Action['label']))
  if (open === undefined) throw new Error('Missing Open action')
  await open.action({}, new MouseEvent('click', { bubbles: true, cancelable: true }))
}

type ImageAttachment = WithLookup<Attachment> | BlobType

interface PopupProps {
  value: ImageAttachment
  images?: ImageAttachment[]
  imageIndex?: number
  fullSize: boolean
}

interface MountedPopup {
  $destroy: () => void
  $on: (event: string, callback: () => void) => void
}

type PopupConstructor = new (options: { target: HTMLElement, props: PopupProps }) => MountedPopup

function latestPopup (): { Preview: PopupConstructor, props: PopupProps } {
  const call = jest.mocked(showPopup).mock.calls.at(-1)
  if (call === undefined) throw new Error('Missing attachment popup')
  return {
    Preview: call[0] as PopupConstructor,
    props: call[1] as PopupProps
  }
}

describe('ordinary attachment image previews', () => {
  beforeEach(() => {
    jest.mocked(showPopup).mockReturnValue({ id: 'preview', close: () => {}, update: () => {} })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    jest.clearAllMocks()
  })

  it.each([
    ['photo.heic', 'image/heic'],
    ['scan.tiff', 'image/tiff']
  ])('tries the service preview for %s without thumbnail metadata', async (name, mime) => {
    const file = attachment(name, mime)
    const list = new AttachmentList({ target: document.body, props: { attachments: [file] } })
    try {
      await settle()
      const image = document.querySelector<HTMLImageElement>('img')
      expect(image?.getAttribute('src')).toBe(`/files/${file.file}/preview`)
      expect(document.querySelector('.attachment-container')).toBeNull()

      image?.dispatchEvent(new Event('load'))
      await tick()
      expect(document.querySelector('img')).toBe(image)

      image?.dispatchEvent(new Event('error'))
      await settle()
      expect(document.querySelector('img')).toBeNull()
      expect(document.querySelector('.attachment-container .name a')?.textContent?.trim()).toBe(name)
    } finally {
      list.$destroy()
    }
  })

  it.each([
    ['photo.heic', 'image/heic', 'HEIC'],
    ['scan.tiff', 'image/tiff', 'TIFF']
  ])('tries %s in the standard attachment grid, then falls back on error', async (name, mime, extension) => {
    const file = attachment(name, mime)
    const grid = new AttachmentsGrid({ target: document.body, props: { attachments: [file] } })
    try {
      await settle()
      const image = document.querySelector('img')
      expect(image?.getAttribute('src')).toBe(`/files/${file.file}`)

      image?.dispatchEvent(new Event('load'))
      await tick()
      expect(document.querySelector('img')).toBe(image)

      image?.dispatchEvent(new Event('error'))
      await tick()
      expect(document.querySelector('img')).toBeNull()
      expect(document.querySelector('.attachment-container .icon')?.textContent?.trim()).toBe(extension)
    } finally {
      grid.$destroy()
    }
  })

  it('renders a failed TIFF preview as a file tile and excludes it from navigation', async () => {
    const first = attachment('first.png', 'image/png')
    const unsupported = attachment('unsupported.tiff', 'image/tiff')
    const second = attachment('second.webp', 'image/webp')
    const target = document.body.appendChild(document.createElement('div'))
    const grid = new AttachmentsGrid({
      target,
      props: { attachments: [first, unsupported, second], useAttachmentPreview: true }
    })
    await settle()
    target.querySelector('img[alt="unsupported.tiff"]')?.dispatchEvent(new Event('error'))
    await settle()

    expect(target.querySelectorAll('.content.image')).toHaveLength(2)
    expect(target.querySelector('.attachment-container .icon')?.textContent?.trim()).toBe('TIFF')
    const download = target.querySelector<HTMLAnchorElement>('.attachment-container .name a')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    download?.dispatchEvent(click)
    await tick()
    expect(click.defaultPrevented).toBe(false)
    expect(showPopup).not.toHaveBeenCalled()

    target.querySelector<HTMLElement>('.content.image')?.click()
    const { props } = latestPopup()
    expect(props.images?.map((image) => image.name)).toEqual(['first.png', 'second.webp'])
    expect(props.imageIndex).toBe(0)
    grid.$destroy()
  })

  it('keeps the thumbnail and preview actions for HEIC images with a generated thumbnail', async () => {
    const image: Attachment = {
      ...attachment('photo.heic', 'image/heic'),
      metadata: {
        originalWidth: 100,
        originalHeight: 100,
        thumbnail: { width: 100, height: 100, blurhash: '' }
      }
    }
    const list = new AttachmentList({ target: document.body, props: { attachments: [image] } })
    try {
      await settle()
      const thumbnail = document.querySelector('.content.image')
      expect(thumbnail).not.toBeNull()
      if (thumbnail === null) throw new Error('Missing HEIC thumbnail')
      expect(thumbnail.querySelector('[data-testid="action-Open"]')).not.toBeNull()
      thumbnail.querySelector<HTMLButtonElement>('[data-testid="action-MoreActions"]')?.click()
      const menu = jest.mocked(showPopup).mock.calls.at(-1)?.[1] as { actions: Action[] }
      expect(menu.actions.map(({ label }) => label)).toEqual(expect.arrayContaining(['Open', 'OpenInSidebar']))
      await openFromMenu(thumbnail)
      expect(latestPopup().props.images).toEqual([image])
    } finally {
      list.$destroy()
    }
  })

  it.each(['image/heic', 'image/tiff'])('shows saved drawings and enables editing for %s', async (mime) => {
    const savedDrawing = { content: 'saved drawing' }
    mockFindDrawings.mockResolvedValueOnce([savedDrawing])
    showAttachmentPreviewPopup(attachment('scan', mime))
    const { Preview, props } = latestPopup()
    const popup = new Preview({ target: document.body, props })
    try {
      await settle()
      expect({
        drawing: document.querySelector('.hulyModal-container output')?.textContent,
        editEnabled: control('Edit')?.disabled === false
      }).toEqual({ drawing: savedDrawing.content, editEnabled: true })
    } finally {
      popup.$destroy()
      mockFindDrawings.mockReset().mockResolvedValue([])
    }
  })

  it.each(['image/apng', 'image/pjpeg', 'image/x-png', 'image/x-ms-bmp', ' IMAGE/PNG ; charset=binary'])(
    'renders %s as a navigable image',
    async (mime) => {
      const first = attachment('first.png', 'image/png')
      const second = attachment('second.png', mime)
      const grid = new AttachmentsGrid({
        target: document.body,
        props: { attachments: [first, second], useAttachmentPreview: true }
      })
      await tick()
      await tick()

      document.querySelector<HTMLElement>('.content.image')?.click()
      expect(latestPopup().props.images?.map(({ file }) => file)).toEqual([first.file, second.file])
      grid.$destroy()
    }
  )

  it.each([
    ['list', 'thumbnail'],
    ['list', 'menu'],
    ['grid', 'thumbnail'],
    ['grid', 'menu']
  ])('navigates the attachment %s from its %s', async (layout, entry) => {
    const first = attachment('first.png', 'image/png')
    const unsupported = attachment('scan.tiff', 'image/tiff')
    const middle = attachment('middle.png', ' IMAGE/PNG ; charset=binary')
    const last = attachment('last.webp', 'image/webp')
    const attachments = [first, unsupported, middle, last]
    const target = document.body
    const list =
      layout === 'list'
        ? new AttachmentList({ target, props: { attachments } })
        : new AttachmentsGrid({ target, props: { attachments, useAttachmentPreview: true } })
    await settle()
    target.querySelector('img[alt="scan.tiff"]')?.dispatchEvent(new Event('error'))
    await settle()
    const thumbnails = target.querySelectorAll<HTMLElement>('.content.image')
    expect(thumbnails).toHaveLength(3)
    expect(target.querySelector('.attachment-container .icon')?.textContent?.trim()).toBe('TIFF')
    if (entry === 'menu') await openFromMenu(thumbnails[1])
    else thumbnails[1].click()

    const { Preview, props } = latestPopup()
    const popup = new Preview({ target: document.body, props })
    const otherHandler = jest.fn()
    window.addEventListener('keydown', otherHandler)
    const arrow = async (key: string): Promise<void> => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      document.querySelector('.antiTitle')?.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(otherHandler).not.toHaveBeenCalled()
      await settle()
    }
    try {
      await settle()
      expect(title()).toBe(middle.name)
      expect(props.images?.map(({ file }) => file)).toEqual([first.file, middle.file, last.file])
      expect(props.imageIndex).toBe(1)
      control('Previous')?.click()
      await settle()
      expect(title()).toBe(first.name)
      await arrow('ArrowLeft')
      expect(title()).toBe(first.name)
      await arrow('ArrowRight')
      expect(title()).toBe(middle.name)
      control('Edit')?.click()
      await settle()
      expect(document.querySelector<HTMLOutputElement>('.hulyModal-container output')?.dataset.file).toBe(middle.file)
      expect(document.querySelector('.hulyModal-container')?.textContent).toContain('Modify')
      await arrow('ArrowRight')
      expect(title()).toBe(middle.name)
      await arrow('ArrowLeft')
      expect(title()).toBe(middle.name)
      control('Next')?.click()
      await settle()
      expect(title()).toBe(middle.name)
      control('Previous')?.click()
      await settle()
      expect(title()).toBe(middle.name)
      control('Edit')?.click()
      await settle()
      control('Next')?.click()
      await settle()
      expect(title()).toBe(last.name)
      await arrow('ArrowRight')
      expect(title()).toBe(last.name)
    } finally {
      window.removeEventListener('keydown', otherHandler)
      popup.$destroy()
      list.$destroy()
    }
  })

  it('navigates from a thumbnail in the default attachment grid', async () => {
    const first = attachment('first.png', 'image/png')
    const second = attachment('second.webp', 'image/webp')
    const grid = new AttachmentsGrid({
      target: document.body,
      props: { attachments: [first, attachment('document.pdf', 'application/pdf'), second] }
    })
    let popup: MountedPopup | undefined
    try {
      await settle()
      document.querySelector<HTMLImageElement>('img[alt="second.webp"]')?.click()
      const { Preview, props } = latestPopup()
      expect(props.images?.map(({ file }) => file)).toEqual([first.file, second.file])
      expect(props.imageIndex).toBe(1)
      popup = new Preview({ target: document.body, props })
      await settle()
      expect(title()).toBe(second.name)
      control('Previous')?.click()
      await settle()
      expect(title()).toBe(first.name)
    } finally {
      popup?.$destroy()
      grid.$destroy()
    }
  })

  it.each(['Enter', 'Escape', 'canvas', 'delete', 'tool'])(
    'restores focus after drawing text exits via %s',
    async (exit) => {
      const image = attachment('drawing.png', 'image/png')
      showAttachmentPreviewPopup(image)
      const { Preview, props } = latestPopup()
      const popup = new Preview({ target: document.body, props })
      const modalKey = jest.fn()
      window.addEventListener('keydown', modalKey)
      const observer = globalThis.ResizeObserver
      globalThis.ResizeObserver = jest.fn().mockImplementation(() => ({ observe: jest.fn() }))
      const context = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
      context.mockReturnValue({ reset: jest.fn(), clearRect: jest.fn() } as unknown as CanvasRenderingContext2D)
      try {
        await settle()
        control('Edit')?.click()
        await settle()
        const host = document.querySelector('.hulyModal-container')?.appendChild(document.createElement('div'))
        if (host === undefined) throw new Error('Missing drawing host')
        const options: DrawingProps = {
          colorsList: [],
          getCurrentTheme: () => 'theme-light',
          subscribeOnThemeChange: () => {},
          readonly: false,
          imageWidth: 100,
          imageHeight: 100,
          tool: 'text',
          editorCreated: (editor) => {
            editor.tabIndex = 0
            editor.innerText = 'test'
            editor.focus()
          }
        }
        const board = drawing(host, options)
        board.update?.({ ...options, changingCmdId: '' as CommandUid })
        const editor = document.activeElement
        if (!(editor instanceof HTMLDivElement) || !host.contains(editor)) throw new Error('Missing text editor')
        if (exit === 'canvas') {
          const canvas = board.canvas
          if (canvas === undefined) throw new Error('Missing canvas')
          canvas.setPointerCapture = jest.fn()
          canvas.releasePointerCapture = jest.fn()
          const event = new MouseEvent('pointerdown', { button: 0 }) as PointerEvent
          canvas.onpointerdown?.(event)
          canvas.onpointerup?.(event)
        } else if (exit === 'delete') {
          const button = editor.parentElement?.lastElementChild
          if (button instanceof HTMLElement) button.click()
        } else if (exit === 'tool') {
          board.update?.({ ...options, tool: 'pen' })
        } else {
          editor.dispatchEvent(
            new KeyboardEvent('keydown', { key: exit, ctrlKey: exit === 'Enter', bubbles: true, cancelable: true })
          )
          if (exit === 'Escape') expect(modalKey).not.toHaveBeenCalled()
        }
        await settle()
        expect(editor.isConnected).toBe(false)
        expect(document.activeElement).toBe(document.querySelector('.antiTitle'))
      } finally {
        window.removeEventListener('keydown', modalKey)
        globalThis.ResizeObserver = observer
        context.mockRestore()
        popup.$destroy()
      }
    }
  )

  describe.each([1, 3])('with %i images', (count) => {
    it.each([false, true])('keeps arrows away from the tracker when drawing is %s', async (drawing) => {
      const target = document.body
      const table = target.appendChild(document.createElement('button'))
      table.focus()
      const issues: Doc[] = ['A', 'B', 'C'].map((id) => ({
        _id: id as Doc['_id'],
        _class: 'tracker:class:Issue' as Doc['_class'],
        space: 'project' as Doc['space'],
        modifiedOn: 0,
        modifiedBy: 'user' as Doc['modifiedBy']
      }))
      const tracker = new ListSelectionProvider((offset, _, direction) => {
        if (direction === 'vertical') tracker.updateFocus(issues[(tracker.current() ?? 1) + offset])
      }, false)
      tracker.update(issues)
      tracker.updateFocus(issues[1])
      previewDocument.set(issues[1])
      const select = jest.spyOn(tracker, 'select')
      const handler = new ActionHandler({ target, props: { currentSpace: undefined } })
      const images = ['a.png', 'b.png', 'c.png'].slice(0, count).map((name) => attachment(name, 'image/png'))
      const index = count === 1 ? 0 : 1
      showAttachmentPreviewPopup(images[index], true, images, index)
      const { Preview, props } = latestPopup()
      const popup = new Preview({ target, props })
      const press = async (key: string): Promise<void> => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        await settle()
      }
      try {
        await settle()
        if (drawing) {
          control('Edit')?.click()
          await settle()
          expect(document.querySelector('.hulyModal-container')?.textContent).toContain('Modify')
        }
        const states = []
        for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
          expect(document.activeElement?.classList.contains('antiTitle')).toBe(true)
          await press(key)
          states.push([get(previewDocument)?._id, title()])
        }
        const current = images[index].name
        expect(states).toEqual([
          ['B', current],
          ['B', current],
          ['B', drawing ? current : images[0].name],
          ['B', current]
        ])
        expect(select).not.toHaveBeenCalled()
        const focused = document.activeElement
        if (focused instanceof HTMLElement) focused.blur()
        expect(document.activeElement).toBe(document.body)
        for (const key of ['ArrowDown', 'ArrowUp']) await press(key)
        await press('ArrowRight')
        expect(title()).toBe(drawing ? current : (images[index + 1]?.name ?? current))
        await press('ArrowLeft')
        expect(title()).toBe(current)
        expect(select).not.toHaveBeenCalled()
        table.focus()
        await press('ArrowDown')
        expect(get(previewDocument)).toBe(issues[2])
      } finally {
        popup.$destroy()
        handler.$destroy()
        tracker.destroy()
        previewDocument.set(undefined)
        focusStore.set({})
      }
    })
  })

  it('opens the selected image from More Actions with previous and next images', async () => {
    const first = attachment('first.png', 'image/png')
    const second = attachment('second.png', 'image/png')
    const third = attachment('third.png', 'image/png')
    const grid = new AttachmentsGrid({
      target: document.body,
      props: { attachments: [first, second, third], useAttachmentPreview: true }
    })
    await tick()
    await tick()

    await openFromMenu(document.querySelectorAll('.content.image')[1])

    const { Preview, props } = latestPopup()
    const popup = new Preview({ target: document.body, props })

    expect(title()).toBe('second.png')
    control('Next')?.click()
    await tick()
    expect(title()).toBe('third.png')
    control('Previous')?.click()
    await tick()
    control('Previous')?.click()
    await tick()
    expect(title()).toBe('first.png')
    popup.$destroy()
    grid.$destroy()
  })

  it('navigates in bounded order and reopens the selected file through the existing API', async () => {
    const first = attachment('first.png', 'image/png')
    const second = attachment('second.png', 'image/png')
    showAttachmentPreviewPopup(first, true, [first, second], 0)
    const initial = latestPopup()
    let popup = new initial.Preview({ target: document.body, props: initial.props })
    const click = async (label: string): Promise<void> => {
      control(label)?.click()
      await tick()
    }

    expect(title()).toBe('first.png')
    await click('Previous')
    expect(title()).toBe('first.png')
    await click('Next')
    expect(title()).toBe('second.png')
    await click('Next')
    expect(title()).toBe('second.png')
    await click('Previous')
    expect(title()).toBe('first.png')
    await click('Next')
    expect(title()).toBe('second.png')

    popup.$on('close', () => {
      popup.$destroy()
    })
    await click('Close')
    expect(document.querySelector('.hulyModal-container')).toBeNull()

    showAttachmentPreviewPopup(second, true, [first, second], 1)
    const reopened = latestPopup()
    popup = new reopened.Preview({ target: document.body, props: reopened.props })
    expect(title()).toBe('second.png')
    expect(control('Next')).toBeDefined()
    popup.$destroy()
  })
})
