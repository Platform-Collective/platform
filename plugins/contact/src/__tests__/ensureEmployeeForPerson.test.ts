// SPDX-License-Identifier: EPL-2.0

import core, {
  Account,
  AccountRole,
  AccountUuid,
  Class,
  Client,
  Doc,
  DocumentQuery,
  FindOptions,
  FindResult,
  Hierarchy,
  matchQuery,
  MeasureMetricsContext,
  Person as GlobalPerson,
  PersonId,
  Ref,
  SocialId,
  SocialIdType,
  SortingOrder,
  toFindResult,
  Tx,
  TxApplyIf,
  TxCreateDoc,
  TxFactory,
  TxMixin,
  TxProcessor,
  TxResult,
  TxUpdateDoc,
  WithLookup
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import contact, { AvatarType, Employee, Person, SocialIdentity } from '..'
import { ensureEmployeeForPerson } from '../utils'

const socialIds: SocialId[] = [
  {
    _id: 'email:person@example.com' as PersonId,
    type: SocialIdType.EMAIL,
    value: 'person@example.com',
    key: 'email:person@example.com',
    verifiedOn: 100
  },
  {
    _id: 'github:person' as PersonId,
    type: SocialIdType.GITHUB,
    value: 'person',
    key: 'github:person',
    verifiedOn: 100
  }
]

const account: Account = {
  uuid: 'account-1' as AccountUuid,
  role: AccountRole.User,
  primarySocialId: socialIds[0]._id,
  socialIds: socialIds.map((socialId) => socialId._id),
  fullSocialIds: socialIds
}

const globalPerson: GlobalPerson = {
  uuid: account.uuid,
  firstName: 'Test',
  lastName: 'Person'
}

class MemoryClient implements Pick<Client, 'findOne' | 'findAll' | 'tx'> {
  readonly docs = new Map<Ref<Doc>, Doc>()
  private readonly hierarchy = new Hierarchy()

  constructor () {
    jest.spyOn(this.hierarchy, 'getBaseClass').mockImplementation((_class) => {
      return _class === contact.mixin.Employee ? contact.class.Person : _class
    })
    jest.spyOn(this.hierarchy, 'isDerived').mockImplementation((_class, base) => {
      return (
        _class === base ||
        base === core.class.Doc ||
        (_class === contact.class.Person && base === contact.class.Contact) ||
        (_class === contact.class.SocialIdentity && base === core.class.AttachedDoc)
      )
    })
  }

  async findOne<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<WithLookup<T> | undefined> {
    return (await this.findAll(_class, query, { ...options, limit: 1 }))[0]
  }

  async findAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    await Promise.resolve()
    return toFindResult(this.findAllSync(_class, query, options))
  }

  private findAllSync<T extends Doc> (_class: Ref<Class<T>>, query: DocumentQuery<T>, options?: FindOptions<T>): T[] {
    const stored = Array.from(this.docs.values()).map((doc) => {
      if (_class === contact.mixin.Employee && Hierarchy.hasMixin(doc, contact.mixin.Employee)) {
        const mixin = (doc as unknown as Record<string, unknown>)[contact.mixin.Employee]
        if (typeof mixin === 'object' && mixin !== null) {
          return { ...doc, ...mixin }
        }
      }
      return doc
    })
    const result = matchQuery(stored, query, _class, this.hierarchy) as T[]
    if (options?.sort?._id === SortingOrder.Ascending) {
      result.sort((left, right) => left._id.localeCompare(right._id))
    }
    return result.slice(0, options?.limit ?? result.length)
  }

  async tx (tx: Tx): Promise<TxResult> {
    await Promise.resolve()
    if (tx._class === core.class.TxApplyIf) {
      const apply = tx as TxApplyIf
      const matches = (query: { _class: Ref<Class<Doc>>, query: DocumentQuery<Doc> }): boolean =>
        this.findAllSync(query._class, query.query).length > 0
      if (!(apply.match ?? []).every(matches) || (apply.notMatch ?? []).some(matches)) {
        return {}
      }
      for (const operation of apply.txes) {
        this.apply(operation)
      }
      return { success: true }
    }
    this.apply(tx)
    return {}
  }

  private apply (tx: Tx): void {
    if (tx._class === core.class.TxCreateDoc) {
      const create = tx as TxCreateDoc<Doc>
      if (this.docs.has(create.objectId)) throw new Error('Duplicate document ID')
      this.docs.set(create.objectId, TxProcessor.createDoc2Doc(create))
      return
    }
    if (tx._class === core.class.TxUpdateDoc) {
      const update = tx as TxUpdateDoc<Doc>
      const doc = this.docs.get(update.objectId)
      if (doc === undefined) throw new Error('Document not found')
      TxProcessor.updateDoc2Doc(doc, update)
      return
    }
    if (tx._class === core.class.TxMixin) {
      const mixin = tx as TxMixin<Doc, Doc>
      const doc = this.docs.get(mixin.objectId)
      if (doc === undefined) throw new Error('Document not found')
      TxProcessor.updateMixin4Doc(doc, mixin)
      return
    }
    throw new Error('Unsupported transaction')
  }

  add (doc: Doc): void {
    this.docs.set(doc._id, doc)
  }

  all<T extends Doc> (_class: Ref<Class<T>>): T[] {
    return this.findAllSync(_class, {})
  }
}

function makePerson (id: string, personUuid: AccountUuid = account.uuid): Person {
  return {
    _id: id as Ref<Person>,
    _class: contact.class.Person,
    space: contact.space.Contacts,
    modifiedOn: 0,
    modifiedBy: account.primarySocialId,
    name: 'Person,Test',
    personUuid,
    avatarType: AvatarType.COLOR
  }
}

function makeSocialIdentity (person: Ref<Person>, socialId: SocialId): SocialIdentity {
  return {
    ...socialId,
    _id: socialId._id as SocialIdentity['_id'],
    _class: contact.class.SocialIdentity,
    space: contact.space.Contacts,
    modifiedOn: 0,
    modifiedBy: account.primarySocialId,
    attachedTo: person,
    attachedToClass: contact.class.Person,
    collection: 'socialIds'
  }
}

async function ensure (client: MemoryClient, orderedSocialIds: SocialId[] = socialIds): Promise<Ref<Employee> | null> {
  const ctx = new MeasureMetricsContext('ensure-employee-test', {})
  return await ensureEmployeeForPerson(ctx, account, account, client, orderedSocialIds, globalPerson)
}

async function activateEmployee (client: MemoryClient, personRef: Ref<Person>): Promise<void> {
  const tx = new TxFactory(account.primarySocialId).createTxMixin(
    personRef,
    contact.class.Person,
    contact.space.Contacts,
    contact.mixin.Employee,
    { active: true, role: 'USER' }
  )
  await client.tx(tx)
}

const identityOrders: SocialId[][] = [socialIds, [socialIds[1], socialIds[0]]]

describe('ensureEmployeeForPerson', () => {
  it('creates one person with all identities for three concurrent first logins', async () => {
    const client = new MemoryClient()

    const results = await Promise.all([ensure(client), ensure(client), ensure(client)])

    const persons = client.all(contact.class.Person)
    expect(persons).toHaveLength(1)
    expect(new Set(results)).toEqual(new Set([persons[0]._id]))
    const identities = client.all(contact.class.SocialIdentity)
    expect(identities).toHaveLength(socialIds.length)
    expect(identities.map((identity) => identity._id).sort()).toEqual(account.socialIds.slice().sort())
    expect(identities.every((identity) => identity.attachedTo === persons[0]._id)).toBe(true)
    const employee = await client.findOne(contact.mixin.Employee, { _id: persons[0]._id as Ref<Employee> })
    expect(employee?.active).toBe(true)
  })

  it('uses the smallest own person for existing duplicates on every login', async () => {
    const client = new MemoryClient()
    const selected = 'person-a' as Ref<Person>
    const other = 'person-b' as Ref<Person>
    client.add(makePerson(selected))
    client.add(makePerson(other))
    client.add(makeSocialIdentity(other, socialIds[0]))

    await expect(ensure(client)).resolves.toBe(selected)
    await expect(ensure(client)).resolves.toBe(selected)
    expect(client.all(contact.class.Person)).toHaveLength(2)
    expect(client.all(contact.class.SocialIdentity)[0].attachedTo).toBe(other)
  })

  it('continues the first login when creating a person is forbidden', async () => {
    const client = new MemoryClient()
    const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    jest.spyOn(client, 'tx').mockRejectedValue(forbidden)

    const result = await ensure(client)

    expect(typeof result).toBe('string')
    expect(client.all(contact.class.Person)).toHaveLength(0)
  })

  it('continues without write access when another identity belongs to a different account', async () => {
    const client = new MemoryClient()
    const own = 'person-a' as Ref<Person>
    const foreignPerson = makePerson('person-foreign', 'account-2' as AccountUuid)
    const ownPerson: Person = { ...makePerson(own), personUuid: undefined }
    client.add(ownPerson)
    client.add(foreignPerson)
    client.add(makeSocialIdentity(own, socialIds[0]))
    client.add(makeSocialIdentity(foreignPerson._id, socialIds[1]))
    const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    jest.spyOn(client, 'tx').mockRejectedValue(forbidden)

    await expect(ensure(client)).resolves.toBe(own)
  })

  it('creates a missing identity on the fixed person in either identity order', async () => {
    for (const orderedSocialIds of identityOrders) {
      const client = new MemoryClient()
      const selected = 'person-a' as Ref<Person>
      const confirmedPerson = 'person-b' as Ref<Person>
      client.add(makePerson(selected))
      client.add(makePerson(confirmedPerson))
      client.add(makeSocialIdentity(confirmedPerson, socialIds[1]))

      await expect(ensure(client, orderedSocialIds)).resolves.toBe(selected)

      const identities = client.all(contact.class.SocialIdentity)
      expect(identities.find((identity) => identity._id === socialIds[0]._id)?.attachedTo).toBe(selected)
      expect(identities.find((identity) => identity._id === socialIds[1]._id)?.attachedTo).toBe(confirmedPerson)
    }
  })

  it('selects the smallest person with confirmed identities in either order', async () => {
    for (const orderedSocialIds of identityOrders) {
      const client = new MemoryClient()
      const selected = 'person-a' as Ref<Person>
      const other = 'person-b' as Ref<Person>
      client.add(makePerson(selected))
      client.add(makePerson(other))
      client.add(makeSocialIdentity(selected, socialIds[0]))
      client.add(makeSocialIdentity(other, socialIds[1]))

      await expect(ensure(client, orderedSocialIds)).resolves.toBe(selected)
      await expect(ensure(client, orderedSocialIds.slice().reverse())).resolves.toBe(selected)

      const identities = client.all(contact.class.SocialIdentity)
      expect(identities.find((identity) => identity._id === socialIds[0]._id)?.attachedTo).toBe(selected)
      expect(identities.find((identity) => identity._id === socialIds[1]._id)?.attachedTo).toBe(other)
    }
  })

  it('prefers the active employee in either identity order', async () => {
    for (const selected of ['person-a', 'person-b'] as Ref<Person>[]) {
      for (const orderedSocialIds of identityOrders) {
        const client = new MemoryClient()
        const other = selected === 'person-a' ? ('person-b' as Ref<Person>) : ('person-a' as Ref<Person>)
        client.add(makePerson(selected))
        client.add(makePerson(other))
        client.add(makeSocialIdentity('person-a' as Ref<Person>, socialIds[0]))
        client.add(makeSocialIdentity('person-b' as Ref<Person>, socialIds[1]))
        await activateEmployee(client, selected)

        await expect(ensure(client, orderedSocialIds)).resolves.toBe(selected)
        await expect(ensure(client, orderedSocialIds.slice().reverse())).resolves.toBe(selected)
        expect(await client.findOne(contact.mixin.Employee, { _id: other as Ref<Employee> })).toBeUndefined()
      }
    }
  })

  it('rejects a confirmed identity attached to another account', async () => {
    const client = new MemoryClient()
    const foreignPerson = makePerson('person-foreign', 'account-2' as AccountUuid)
    client.add(makePerson('person-a'))
    client.add(foreignPerson)
    client.add(makeSocialIdentity(foreignPerson._id, socialIds[0]))

    await expect(ensure(client)).rejects.toThrow('Confirmed social identity is attached to the wrong person')
  })
})
