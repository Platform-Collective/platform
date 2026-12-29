// SPDX-License-Identifier: EPL-2.0

import { type Doc } from '@hcengineering/core'
import platform, {
  type Resource,
  getResource,
  PlatformError,
  Severity,
  Status,
  setPlatformStatus
} from '@hcengineering/platform'
import { getClient as getAccountClient } from '@hcengineering/account-client'
import { copyTextToClipboardOldBrowser } from '@hcengineering/presentation'

jest.mock('@hcengineering/account-client', () => ({
  getClient: jest.fn()
}))

jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: jest.fn(),
  getResource: jest.fn(),
  setPlatformStatus: jest.fn(async () => {})
}))

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { Token: 'token' } },
  MessageBox: 'MessageBox',
  IconWithEmoji: 'IconWithEmoji',
  contextStore: { subscribe: jest.fn() },
  copyTextToClipboardOldBrowser: jest.fn(),
  createMarkup: jest.fn(),
  getClient: jest.fn(),
  getMarkup: jest.fn(),
  hasResource: jest.fn(),
  updateAttribute: jest.fn()
}))

jest.mock('@hcengineering/ui', () => ({
  closeTooltip: jest.fn(),
  getCurrentLocation: jest.fn(() => ({ path: ['workbench', 'workspace', 'card'] })),
  getCurrentResolvedLocation: jest.fn(),
  getPanelURI: jest.fn(),
  isPopupPosAlignment: jest.fn(),
  locationToUrl: jest.fn(),
  navigate: jest.fn(),
  panelstore: { subscribe: jest.fn() },
  showPanel: jest.fn(),
  showPopup: jest.fn()
}))

jest.mock('@hcengineering/view-resources', () => ({
  accessDeniedStore: { set: jest.fn() }
}))

jest.mock('@hcengineering/workbench-resources', () => ({
  createWidgetTab: jest.fn()
}))

jest.mock('svelte', () => ({ onDestroy: jest.fn() }))

jest.mock('svelte/store', () => ({
  get: jest.fn(),
  writable: jest.fn((value: unknown) => ({
    set: jest.fn(),
    subscribe: jest.fn(),
    value
  }))
}))

jest.mock('../components/CardSearchItem.svelte', () => ({}), { virtual: true })
jest.mock('../components/navigator/CreateSpace.svelte', () => ({}), { virtual: true })
jest.mock('../../../view-resources/src/components/Move.svelte', () => ({}))
jest.mock('../../../view-resources/src/utils', () => ({
  deleteObjects: jest.fn(),
  getObjectId: jest.fn(),
  getObjectLinkFragment: jest.fn(),
  restrictionStore: { subscribe: jest.fn() }
}))

type TextProvider = (doc: Doc, props?: Record<string, any>) => Promise<string>

interface CopyTextAction {
  CopyTextToClipboard: (
    doc: Doc | Doc[],
    evt: Event,
    props: { textProvider: Resource<TextProvider>, props?: Record<string, any> }
  ) => Promise<void>
}

interface TestClipboardItem {
  data: Record<string, Promise<string>>
}

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: () => null, setItem: () => {} }
})

const { getSpaceAccessPublicLink } = jest.requireActual<typeof import('../utils')>('../utils')
const { actionImpl } = jest.requireActual<{ actionImpl: CopyTextAction }>(
  '@hcengineering/view-resources/src/actionImpl'
)

const textProvider = 'card:function:GetSpaceAccessPublicLink' as Resource<TextProvider>
const space = { _id: 'space-1' } as unknown as Doc
const otherSpace = { _id: 'space-2' } as unknown as Doc
const deniedStatus = new Status(Severity.ERROR, platform.status.AccessLinkAccountRequired, {})
const createAccessLink = jest.fn()
const write = jest.fn()
const writeText = jest.fn()
let copied: string[]

async function copy (doc: Doc | Doc[]): Promise<void> {
  await actionImpl.CopyTextToClipboard(doc, new Event('click'), { textProvider })
}

function setClipboard (mode: 'ClipboardItem' | 'writeText' | 'fallback'): void {
  write.mockReset()
  writeText.mockReset()
  copied = []

  if (mode === 'ClipboardItem') {
    class ClipboardItemMock implements TestClipboardItem {
      constructor (readonly data: Record<string, Promise<string>>) {}
    }

    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: ClipboardItemMock })
    write.mockImplementation(async (items: TestClipboardItem[]) => {
      copied.push(await items[0].data['text/plain'])
    })
  } else {
    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: undefined })
  }

  writeText.mockImplementation(async (text: string) => {
    copied.push(text)
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: mode === 'fallback' ? undefined : { write, writeText } }
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getResource).mockResolvedValue(getSpaceAccessPublicLink)
  jest.mocked(getAccountClient).mockReturnValue({ createAccessLink } as unknown as ReturnType<typeof getAccountClient>)
  jest.mocked(copyTextToClipboardOldBrowser).mockImplementation((text: string) => {
    copied.push(text)
  })
})

describe.each(['ClipboardItem', 'writeText', 'fallback'] as const)('copy access link with %s', (mode) => {
  beforeEach(() => {
    setClipboard(mode)
  })

  it('keeps the clipboard unchanged and shows the status when link creation is denied', async () => {
    createAccessLink.mockRejectedValue(new PlatformError(deniedStatus))

    await copy(space)

    expect(setPlatformStatus).toHaveBeenCalledWith(deniedStatus)
    expect(copied).toEqual([])
  })

  it('copies nothing when one link in a multiple selection is denied', async () => {
    createAccessLink
      .mockResolvedValueOnce('https://example.test/space-1')
      .mockRejectedValueOnce(new PlatformError(deniedStatus))

    await copy([space, otherSpace])

    expect(setPlatformStatus).toHaveBeenCalledWith(deniedStatus)
    expect(copied).toEqual([])
  })

  it('copies a successfully created link', async () => {
    createAccessLink.mockResolvedValue('https://example.test/space-1')

    await copy(space)

    expect(copied).toEqual(['https://example.test/space-1'])
    expect(setPlatformStatus).not.toHaveBeenCalled()
  })
})

it('uses the writeText fallback when the clipboard write itself aborts', async () => {
  setClipboard('ClipboardItem')
  write.mockRejectedValue(new DOMException('Clipboard write aborted', 'AbortError'))
  createAccessLink.mockResolvedValue('https://example.test/space-1')
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

  try {
    await copy(space)
  } finally {
    consoleError.mockRestore()
  }

  expect(writeText).toHaveBeenCalledWith('https://example.test/space-1')
  expect(copied).toEqual(['https://example.test/space-1'])
})

it('creates the ClipboardItem and starts the write during the user gesture', async () => {
  setClipboard('ClipboardItem')
  let resolveLink!: (link: string) => void
  createAccessLink.mockReturnValue(
    new Promise<string>((resolve) => {
      resolveLink = resolve
    })
  )

  const copying = copy(space)

  expect(write).toHaveBeenCalledTimes(1)
  resolveLink('https://example.test/space-1')
  await copying
  expect(copied).toEqual(['https://example.test/space-1'])
})
