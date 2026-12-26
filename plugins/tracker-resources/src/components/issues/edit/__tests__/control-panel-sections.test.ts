// SPDX-License-Identifier: EPL-2.0

import {
  AccountRole,
  setCurrentAccount,
  type Account,
  type Class,
  type Client,
  type Doc,
  type Ref
} from '@hcengineering/core'
import { findAttributeEditor, type KeyedAttribute } from '@hcengineering/presentation'
import type { AnyComponent } from '@hcengineering/ui'
import * as sectionUtils from '../control-panel-sections'
import {
  isPanelSectionCollapsed,
  panelSectionStorageKey,
  setPanelSectionCollapsed,
  type SectionStorage
} from '../control-panel-sections'

jest.mock('@hcengineering/presentation', () => ({ findAttributeEditor: jest.fn() }))

interface RenderableSectionUtils {
  filterRenderableAttributes?: (client: Client, _class: Ref<Class<Doc>>, keys: KeyedAttribute[]) => KeyedAttribute[]
}

const renderableUtils: RenderableSectionUtils = sectionUtils
const mockedFindAttributeEditor = jest.mocked(findAttributeEditor)

function memoryStorage (): SectionStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    }
  }
}

const brokenStorage: SectionStorage = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  },
  removeItem: () => {
    throw new Error('blocked')
  }
}

function setCurrentUser (uuid: string): void {
  const account: Account = {
    uuid: uuid as Account['uuid'],
    role: AccountRole.User,
    primarySocialId: uuid as Account['primarySocialId'],
    socialIds: [],
    fullSocialIds: []
  }
  setCurrentAccount(account)
}

describe('panel section collapse state', () => {
  beforeEach(() => {
    setCurrentUser('user-a')
  })

  it('is expanded by default', () => {
    expect(isPanelSectionCollapsed('dates', memoryStorage())).toBe(false)
  })

  it('remembers a collapsed section in browser storage and forgets it when expanded again', () => {
    const storage = memoryStorage()
    setPanelSectionCollapsed('dates', true, storage)
    expect(storage.data.get(panelSectionStorageKey('dates'))).toBe('1')
    expect(isPanelSectionCollapsed('dates', storage)).toBe(true)
    expect(isPanelSectionCollapsed('planning', storage)).toBe(false)

    setPanelSectionCollapsed('dates', false, storage)
    expect(storage.data.has(panelSectionStorageKey('dates'))).toBe(false)
    expect(isPanelSectionCollapsed('dates', storage)).toBe(false)
  })

  it('uses one key per user and section, independent of the issue', () => {
    expect(panelSectionStorageKey('details')).toBe('tracker.issuePanel.section.user-a.details.collapsed')
    expect(panelSectionStorageKey('mixin:tracker:mixin:Custom')).toBe(
      'tracker.issuePanel.section.user-a.mixin:tracker:mixin:Custom.collapsed'
    )
  })

  it('does not share collapsed state between users', () => {
    const storage = memoryStorage()
    setPanelSectionCollapsed('dates', true, storage)

    setCurrentUser('user-b')
    expect(isPanelSectionCollapsed('dates', storage)).toBe(false)

    setPanelSectionCollapsed('planning', true, storage)
    expect(isPanelSectionCollapsed('dates', storage)).toBe(false)
    expect(isPanelSectionCollapsed('planning', storage)).toBe(true)

    setCurrentUser('user-a')
    expect(isPanelSectionCollapsed('dates', storage)).toBe(true)
    expect(isPanelSectionCollapsed('planning', storage)).toBe(false)
  })

  it('falls back to expanded and never throws when storage is unavailable', () => {
    expect(isPanelSectionCollapsed('details', brokenStorage)).toBe(false)
    expect(() => {
      setPanelSectionCollapsed('details', true, brokenStorage)
    }).not.toThrow()
    expect(isPanelSectionCollapsed('details', undefined)).toBe(false)
  })
})

describe('renderable panel attributes', () => {
  const client = {} as unknown as Client
  const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>
  const editor = 'editor' as AnyComponent
  const supported = { key: 'supported' } as unknown as KeyedAttribute
  const unsupported = { key: 'unsupported' } as unknown as KeyedAttribute

  beforeEach(() => {
    mockedFindAttributeEditor.mockReset()
    mockedFindAttributeEditor.mockImplementation((_client, _class, key) => {
      const name = typeof key === 'string' ? key : key.key
      return name === 'supported' ? editor : undefined
    })
  })

  it('omits attributes without an inline editor', () => {
    expect(renderableUtils.filterRenderableAttributes?.(client, issueClass, [unsupported, supported])).toEqual([
      supported
    ])
  })

  it('returns no keys when every attribute lacks an inline editor', () => {
    expect(renderableUtils.filterRenderableAttributes?.(client, issueClass, [unsupported])).toEqual([])
  })
})
