// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import type { Ref, Space, TxOperations } from '@hcengineering/core'
import tags from '@hcengineering/tags'
import type { BitrixClient } from '../client'
import bitrix from '../index'
import { performSynchronization, syncDocument, type SyncOptions } from '../sync'
import { BitrixEntityType, type BitrixEntityMapping, type BitrixSyncDoc } from '../types'
import { convert, type ConvertResult } from '../utils'

jest.mock('../utils', () => ({ convert: jest.fn() }))

const space = 'test-space' as Ref<Space>

function mapping (type: BitrixEntityType): SyncOptions['mapping'] {
  return {
    _id: type as string as Ref<BitrixEntityMapping>,
    _class: bitrix.class.EntityMapping,
    space,
    modifiedOn: 1,
    modifiedBy: 'test-user' as BitrixSyncDoc['modifiedBy'],
    ofClass: type === BitrixEntityType.Company ? contact.class.Organization : contact.class.Person,
    type,
    bitrixFields: {},
    fields: 0,
    comments: false,
    activity: false,
    attachments: false,
    $lookup: { fields: [] }
  }
}

function page (ids: string[], next?: number, total = ids.length): object {
  return { result: ids.map((ID) => ({ ID })), total, next }
}

interface SyncFixture {
  ops: SyncOptions
  call: jest.Mock
  commit: jest.Mock
  monitor: jest.Mock
  report: jest.Mock
  remove: jest.Mock
  addCollection: jest.Mock
  knownTags: string[][]
  setReference: jest.Mock
}

function setup (
  existingDocs: BitrixSyncDoc[] = [],
  memberContacts = ['previous-contact'],
  membersOf: (organization: string) => string[] = () => memberContacts
): SyncFixture {
  const companyMapping = mapping(BitrixEntityType.Company)
  const contactMapping = mapping(BitrixEntityType.Contact)
  const remove = jest.fn()
  const addCollection = jest.fn()
  const commit = jest.fn().mockResolvedValue({ result: true, time: 1, serverTime: 1 })
  const monitor = jest.fn()
  const report = jest.fn()
  const call = jest.fn().mockImplementation(async (method: string) => {
    switch (method) {
      case 'crm.timeline.comment.fields':
        return { result: {} }
      case 'crm.enum.ownertype':
      case 'user.search':
        return page([])
      case 'crm.company.list':
        return page(['company'])
      case 'crm.contact.list':
        return page([])
      default:
        throw new Error(method)
    }
  })
  const companyTag = { _id: 'company-tag' as Ref<BitrixSyncDoc>, _class: tags.class.TagElement, space }
  const knownTags: string[][] = []
  const setReference = jest.fn()
  jest
    .mocked(convert)
    .mockImplementation(async (_client, entity, _space, _fields, raw, _users, _existing, _categories, tags) => {
      knownTags.push(tags.map((tag) => tag._id))
      const document: BitrixSyncDoc = {
        _id: `huly-${String(raw.ID)}` as Ref<BitrixSyncDoc>,
        _class: entity.ofClass,
        space,
        modifiedOn: 1,
        modifiedBy: 'test-user' as BitrixSyncDoc['modifiedBy'],
        bitrixId: String(raw.ID),
        type: entity.type
      }
      const result: ConvertResult = {
        document,
        mixins: {},
        extraDocs: raw.ID === 'company' ? [{ ...document, ...companyTag }] : [],
        extraSync: [],
        gmailDocuments: [],
        blobs: [],
        syncRequests:
          raw.ID === 'reference-owner'
            ? [{ type: BitrixEntityType.Contact, bitrixId: 'target', update: setReference }]
            : raw.ID === 'company-contact'
              ? [{ type: BitrixEntityType.Company, bitrixId: 'company', update: setReference }]
              : [],
        postOperations: []
      }
      return result
    })
  const client = {
    getHierarchy: () => ({ hasMixin: () => false, as: (doc: BitrixSyncDoc) => doc }),
    findAll: jest.fn(async (_class: string, query: Record<string, { $in?: string[] }>) => {
      if (_class === bitrix.class.EntityMapping) return [companyMapping, contactMapping]
      if (_class === contact.class.Member) {
        return membersOf(String(query.attachedTo)).map((contact) => ({ contact }))
      }
      if (query._id?.$in !== undefined) {
        return existingDocs.filter((doc) => doc._class === _class && query._id.$in?.includes(doc._id) === true)
      }
      const ids = query[bitrix.mixin.BitrixSyncDoc + '.bitrixId']?.$in
      return existingDocs.filter((doc) => doc._class === _class && ids?.includes(doc.bitrixId) === true)
    }),
    apply: () => ({
      createDoc: async (_class: string, _space: string, _data: object, id: string) => id,
      createMixin: async () => ({}),
      commit
    }),
    remove,
    addCollection
  }
  const ops: SyncOptions = {
    client: client as unknown as TxOperations,
    bitrixClient: { call } as unknown as BitrixClient,
    space,
    mapping: companyMapping,
    limit: 10,
    direction: 'ASC',
    frontUrl: '',
    loginInfo: { account: '', token: '' },
    monitor,
    report
  }
  return { ops, call, commit, monitor, report, remove, addCollection, knownTags, setReference }
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
})

it('only reports confirmed records and keeps a failed write out of the known tags', async () => {
  const { ops, call, commit, monitor, report, knownTags } = setup()
  call.mockImplementation(async (method: string) =>
    method === 'crm.company.list' ? page(['company', 'second']) : page([])
  )
  commit.mockResolvedValueOnce({ result: false, time: 1, serverTime: 1 })

  const records = await performSynchronization(ops)

  expect(records.map(({ bitrixId }) => bitrixId)).toEqual(['second'])
  expect(monitor).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledWith({ synchronized: 1, failed: 1, recordsRead: 2, incomplete: false })
  expect(knownTags.slice(0, 2)).toEqual([[], []])
})

it('counts a nested page failure and preserves existing organization members', async () => {
  const { ops, call, remove, report, addCollection } = setup()
  call.mockImplementation(async (method: string, query: { start?: number }) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') {
      if (query.start === 0) return page(['contact'], 1, 2)
      throw new Error('Second source page unavailable')
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(remove).not.toHaveBeenCalled()
  expect(addCollection).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith({ synchronized: 2, failed: 0, recordsRead: 1, incomplete: true })
})

it('preserves organization members when the contact limit cuts into the final page', async () => {
  const { ops, call, remove, addCollection, commit, report } = setup()
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') return page(Array.from({ length: 101 }, (_, index) => String(index)))
    return page([])
  })

  await performSynchronization(ops)

  expect(remove).not.toHaveBeenCalled()
  expect(addCollection).toHaveBeenCalledTimes(100)
  expect(commit).toHaveBeenCalledTimes(101)
  expect(report).toHaveBeenCalledWith({ synchronized: 101, failed: 0, recordsRead: 1, incomplete: true })
})

it('starts reconciliation at the first page even when the parent starts later', async () => {
  const { ops, call, remove } = setup([existingContact('6')], ['huly-6'])
  call.mockImplementation(async (method: string) =>
    method === 'crm.company.list' ? page(['7'], undefined, 51) : page([])
  )

  await performSynchronization({ ...ops, skip: 50 })

  expect(call).toHaveBeenCalledWith('crm.contact.list', expect.objectContaining({ start: 0 }))
  expect(call).toHaveBeenCalledWith('crm.contact.company.items.get', { id: '6' })
  expect(remove).toHaveBeenCalledTimes(1)
})

it('reports when setup aborts before reading records', async () => {
  const { ops, call, report } = setup()
  call.mockRejectedValueOnce(new Error('Source unavailable'))

  await expect(performSynchronization(ops)).rejects.toThrow('Source unavailable')
  expect(report).toHaveBeenCalledWith({ synchronized: 0, failed: 1, recordsRead: 0, incomplete: false })
})

it('sets a nested reference only after the referenced write is confirmed', async () => {
  const { ops, call, commit, setReference, report } = setup()
  call.mockImplementation(async (method: string, query: { filter?: { ID?: string } }) => {
    if (method === 'crm.company.list') return page(['reference-owner'])
    if (method === 'crm.contact.list') return page(query.filter?.ID === 'target' ? ['target'] : [])
    return page([])
  })
  commit.mockRejectedValueOnce(new Error('Workspace unavailable'))

  await performSynchronization(ops)

  expect(setReference).not.toHaveBeenCalled()
  expect(report).toHaveBeenLastCalledWith({ synchronized: 1, failed: 1, recordsRead: 1, incomplete: false })

  await performSynchronization(ops)

  expect(setReference).toHaveBeenCalledWith('huly-target')
  expect(report).toHaveBeenLastCalledWith({ synchronized: 2, failed: 0, recordsRead: 1, incomplete: false })
})

it('preserves existing organization members if a contact write fails on an exhausted source', async () => {
  const { ops, call, commit, remove, addCollection, report } = setup()
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') return page(['failed', 'confirmed'])
    return page([])
  })
  commit.mockResolvedValueOnce({ result: true }).mockResolvedValueOnce({ result: false })

  await performSynchronization(ops)

  expect(remove).not.toHaveBeenCalled()
  expect(addCollection).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith({ synchronized: 2, failed: 1, recordsRead: 1, incomplete: false })
})

it('preserves members and adds confirmed contacts when the total drops between pages', async () => {
  const { ops, call, remove, report, addCollection } = setup([], ['huly-C'])
  call.mockImplementation(async (method: string, query: { start?: number }) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') {
      // A leaves between pages. In the new list [B, C], offset 2 is already past C.
      return query.start === 0 ? page(['A', 'B'], 2, 3) : page([], undefined, 2)
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(remove).not.toHaveBeenCalled()
  expect(addCollection.mock.calls.map((args) => args[5])).toEqual([{ contact: 'huly-A' }, { contact: 'huly-B' }])
  expect(report).toHaveBeenCalledWith({ synchronized: 3, failed: 0, recordsRead: 1, incomplete: true })
})

it('removes only unmatched members after a stable contiguous multi-page scan', async () => {
  const { ops, call, remove, report, addCollection } = setup([existingContact('6')], ['huly-C', 'huly-6'])
  call.mockImplementation(async (method: string, query: { start?: number }) => {
    if (method === 'crm.company.list') return page(['7'])
    if (method === 'crm.contact.list') {
      return query.start === 0 ? page(['A', 'B'], 2, 3) : page(['C'], undefined, 3)
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(call).toHaveBeenCalledWith('crm.contact.list', expect.objectContaining({ start: 2 }))
  expect(remove.mock.calls).toEqual([[{ contact: 'huly-6' }]])
  expect(addCollection).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledWith({ synchronized: 4, failed: 0, recordsRead: 1, incomplete: false })
})

it.each([
  { name: 'a gap in the reported offset', first: page(['A'], 2, 3), second: page(['C'], undefined, 3), calls: 1 },
  { name: 'a stalled continuation', first: page(['A'], 0, 3), second: page(['C'], undefined, 3), calls: 1 },
  { name: 'an empty continuation', first: page(['A'], 1, 4), second: page([], 2, 4), calls: 2 },
  { name: 'a terminal shortfall', first: page(['A'], 1, 3), second: page([], undefined, 3), calls: 2 }
])('reports $name and preserves existing members', async ({ first, second, calls }) => {
  const { ops, call, remove, report, addCollection } = setup()
  let contactCalls = 0
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') {
      contactCalls++
      if (contactCalls === 1) return first
      if (contactCalls === 2) return second
      throw new Error('Unexpected extra page')
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(contactCalls).toBe(calls)
  expect(report).toHaveBeenCalledWith({ synchronized: 2, failed: 0, recordsRead: 1, incomplete: true })
  expect(remove).not.toHaveBeenCalled()
  expect(addCollection).toHaveBeenCalledTimes(1)
})

it('reports a terminal shortfall even when it consumes the entire write budget', async () => {
  const { ops, call, commit, report } = setup()
  call.mockImplementation(async (method: string) =>
    method === 'crm.company.list' ? page(['company'], undefined, 2) : page([])
  )

  await performSynchronization({ ...ops, limit: 1 })

  expect(report).toHaveBeenCalledWith({ synchronized: 1, failed: 0, recordsRead: 1, incomplete: true })
  expect(commit).toHaveBeenCalledTimes(1)
})

it('reports progress for a fresh mapped document and reuses its ID when it becomes stale', async () => {
  const mapped: BitrixSyncDoc = {
    _id: 'existing-id' as Ref<BitrixSyncDoc>,
    _class: contact.class.Organization,
    space,
    modifiedOn: 1,
    modifiedBy: 'test-user' as BitrixSyncDoc['modifiedBy'],
    bitrixId: 'company',
    type: BitrixEntityType.Company,
    syncTime: Date.now()
  }
  const { ops, commit, monitor, report } = setup([mapped])

  expect(await performSynchronization(ops)).toEqual([])
  expect(monitor).toHaveBeenCalledWith(1)
  expect(report).toHaveBeenLastCalledWith({ synchronized: 0, failed: 0, recordsRead: 1, incomplete: false })
  expect(commit).not.toHaveBeenCalled()

  mapped.syncTime = 0
  const records = await performSynchronization(ops)

  expect(records.map(({ _id }) => _id)).toEqual([mapped._id])
  expect(commit).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenLastCalledWith({ synchronized: 1, failed: 0, recordsRead: 1, incomplete: false })
})

it('uses the single available attempt when the first row write is rejected', async () => {
  const { ops, call, commit, report } = setup()
  call.mockImplementation(async (method: string) =>
    method === 'crm.company.list' ? page(['first', 'second']) : page([])
  )
  commit.mockResolvedValueOnce({ result: false, time: 1, serverTime: 1 })

  expect(await performSynchronization({ ...ops, limit: 1 })).toEqual([])
  expect(commit).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith({ synchronized: 0, failed: 1, recordsRead: 1, incomplete: true })
})

it('resolves the public document sync without a value and reports a confirmed write', async () => {
  const { ops, monitor } = setup()
  const converted = await convert(ops.client, ops.mapping, space, [], { ID: 'direct' }, new Map(), undefined, [], [])

  await expect(
    syncDocument(ops.client, undefined, converted, ops.loginInfo, ops.frontUrl, ops, new Map(), monitor)
  ).resolves.toBeUndefined()
  expect(monitor).toHaveBeenCalledWith(converted)
})

it.each([
  {
    name: 'the total changes',
    initialTotal: 3,
    ids: ['A', 'B', 'C', 'D'],
    middle: page(['B'], 2, 4),
    last: page(['C', 'D'], undefined, 4)
  },
  {
    name: 'a page contains a duplicate',
    initialTotal: 4,
    ids: ['A', 'B', 'C'],
    middle: page(['A', 'B'], 3, 4),
    last: page(['C'], undefined, 4)
  }
])('keeps importing contacts without removing members when $name', async ({ initialTotal, ids, middle, last }) => {
  const { ops, call, remove, addCollection, report } = setup()
  let contactCalls = 0
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') return [page(['A'], 1, initialTotal), middle, last][contactCalls++]
    return page([])
  })

  await performSynchronization(ops)

  expect(contactCalls).toBe(3)
  expect(addCollection.mock.calls.map((args) => args[5])).toEqual(ids.map((id) => ({ contact: `huly-${id}` })))
  expect(remove).not.toHaveBeenCalled()
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ failed: 0, incomplete: true }))
})

it.each([true, false])(
  'adds the deferred company membership only if the contact write is confirmed (%s)',
  async (confirmed) => {
    const { ops, call, commit, addCollection, remove, report, monitor, setReference } = setup()
    call.mockImplementation(async (method: string, query: { filter?: { COMPANY_ID?: string } }) => {
      if (method === 'crm.company.list') return page(['company'])
      if (method === 'crm.contact.list') {
        return page(
          query.filter?.COMPANY_ID === 'company' ? ['company-contact', 'company-contact'] : ['company-contact']
        )
      }
      return page([])
    })
    commit.mockResolvedValueOnce({ result: true }).mockResolvedValueOnce({ result: confirmed })

    await performSynchronization({ ...ops, mapping: mapping(BitrixEntityType.Contact) })

    expect(setReference).toHaveBeenCalledWith('huly-company')
    expect(addCollection).toHaveBeenCalledTimes(confirmed ? 1 : 0)
    if (confirmed) expect(addCollection.mock.calls[0][5]).toEqual({ contact: 'huly-company-contact' })
    expect(remove).not.toHaveBeenCalled()
    expect(monitor).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        synchronized: confirmed ? 2 : 1,
        failed: confirmed ? 0 : 1
      })
    )
  }
)

it.each([
  { name: 'a duplicate-only page followed by new rows', third: page(['B'], undefined, 3), added: ['A', 'B'] },
  { name: 'two consecutive duplicate-only pages', third: page(['A'], 3, 4), added: ['A'] }
])('handles $name without removing members', async ({ third, added }) => {
  const { ops, call, remove, addCollection, report } = setup()
  const pages = [page(['A'], 1, 3), page(['A'], 2, 3), third]
  let contactCalls = 0
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['company'])
    if (method === 'crm.contact.list') return pages[contactCalls++]
    return page([])
  })

  await performSynchronization(ops)

  expect(contactCalls).toBe(3)
  expect(addCollection.mock.calls.map((args) => args[5])).toEqual(added.map((id) => ({ contact: `huly-${id}` })))
  expect(remove).not.toHaveBeenCalled()
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ failed: 0, incomplete: true }))
})

function existingContact (bitrixId: string): BitrixSyncDoc {
  return {
    _id: `huly-${bitrixId}` as Ref<BitrixSyncDoc>,
    _class: contact.class.Person,
    space,
    modifiedOn: 1,
    modifiedBy: 'test-user' as BitrixSyncDoc['modifiedBy'],
    bitrixId,
    type: BitrixEntityType.Contact
  }
}

it('keeps a member skipped by an equal-total page shift and removes a confirmed former member', async () => {
  const { ops, call, remove } = setup([existingContact('3'), existingContact('6')], ['huly-3', 'huly-6'])
  call.mockImplementation(async (method: string, query: { start?: number, id?: string }) => {
    if (method === 'crm.company.list') return page(['7'])
    if (method === 'crm.contact.list') {
      return query.start === 0 ? page(['1', '2'], 2, 4) : page(['4', '5'], undefined, 4)
    }
    if (method === 'crm.contact.company.items.get') {
      return { result: query.id === '3' ? [{ COMPANY_ID: 8 }, { COMPANY_ID: 7 }] : [{ COMPANY_ID: 8 }] }
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(remove.mock.calls).toEqual([[{ contact: 'huly-6' }]])
  expect(call).toHaveBeenCalledWith('crm.contact.company.items.get', { id: '3' })
  expect(call).toHaveBeenCalledWith('crm.contact.company.items.get', { id: '6' })
})

it.each([
  { name: 'a stalled cursor', response: page(['1'], 0, 2) },
  { name: 'an empty continuation', response: page([], 1, 2) },
  { name: 'a truncated terminal page', response: page(['1'], undefined, 2) }
])('reports setup failure once for $name', async ({ response }) => {
  const { ops, call, report, monitor } = setup()
  let calls = 0
  call.mockImplementation(async (method: string) => {
    if (method === 'user.search') {
      if (++calls > 2) throw new Error('Test call limit exceeded')
      return response
    }
    return page([])
  })

  await expect(performSynchronization(ops)).rejects.toThrow('Invalid Bitrix user pagination')
  expect(calls).toBe(1)
  expect(report).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith({ synchronized: 0, failed: 1, recordsRead: 0, incomplete: false })
  expect(monitor).not.toHaveBeenCalled()
})

it('keeps unmatched members when the binding request fails or its answer is ambiguous', async () => {
  const { ops, call, remove } = setup([existingContact('3'), existingContact('6')], ['huly-3', 'huly-6', 'unmapped'])
  call.mockImplementation(async (method: string, query: { id?: string }) => {
    if (method === 'crm.company.list') return page(['7'])
    if (method === 'crm.contact.company.items.get') {
      if (query.id === '3') throw new Error('Bitrix unavailable')
      return { result: [], next: 1 }
    }
    return page([])
  })

  await performSynchronization(ops)

  expect(remove).not.toHaveBeenCalled()
  expect(call.mock.calls.filter(([method]) => method === 'crm.contact.company.items.get')).toHaveLength(2)
})

it('bounds advancing user pagination', async () => {
  const { ops, call, report } = setup()
  let calls = 0
  call.mockImplementation(async (method: string) => {
    if (method !== 'user.search') return page([])
    if (++calls > 200) throw new Error('Test call limit exceeded')
    return page([String(calls)], calls, 201)
  })

  await expect(performSynchronization(ops)).rejects.toThrow('Bitrix user pagination exceeded the page limit')
  expect(calls).toBe(200)
  expect(report).toHaveBeenCalledTimes(1)
})

it('checks at most 100 membership candidates across the entire import', async () => {
  const members = Array.from({ length: 60 }, (_, index) => existingContact(String(index + 1)))
  const { ops, call, remove } = setup(
    members,
    members.map((member) => member._id)
  )
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['101', '102'])
    if (method === 'crm.contact.company.items.get') return { result: [{ COMPANY_ID: 101 }, { COMPANY_ID: 102 }] }
    return page([])
  })

  await performSynchronization(ops)

  expect(call.mock.calls.filter(([method]) => method === 'crm.contact.company.items.get')).toHaveLength(100)
  expect(remove).not.toHaveBeenCalled()
})

it('spends the last membership check on a former member listed after an unmapped member', async () => {
  const current = Array.from({ length: 99 }, (_, index) => existingContact(String(index + 1001)))
  const { ops, call, remove } = setup([...current, existingContact('6')], [], (organization) =>
    organization === 'huly-7' ? ['unmapped', 'huly-6'] : current.map((member) => member._id)
  )
  call.mockImplementation(async (method: string, query: { id?: string }) => {
    if (method === 'crm.company.list') return page(['101', '7'])
    if (method === 'crm.contact.company.items.get') return { result: [{ COMPANY_ID: query.id === '6' ? 8 : 101 }] }
    return page([])
  })

  await performSynchronization(ops)

  expect(call.mock.calls.filter(([method]) => method === 'crm.contact.company.items.get')).toHaveLength(100)
  expect(remove.mock.calls).toEqual([[{ contact: 'huly-6' }]])
})

it('checks a former member listed after a full batch of unmapped members', async () => {
  const unmapped = Array.from({ length: 100 }, (_, index) => `unmapped-${index}`)
  const { ops, call, remove } = setup([existingContact('6')], [...unmapped, 'huly-6'])
  call.mockImplementation(async (method: string) => {
    if (method === 'crm.company.list') return page(['7'])
    if (method === 'crm.contact.company.items.get') return { result: [{ COMPANY_ID: 8 }] }
    return page([])
  })

  await performSynchronization(ops)

  expect(call.mock.calls.filter(([method]) => method === 'crm.contact.company.items.get')).toHaveLength(1)
  expect(remove.mock.calls).toEqual([[{ contact: 'huly-6' }]])
})
