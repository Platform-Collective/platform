// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  systemAccountUuid,
  TxFactory,
  TxProcessor,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type DocumentUpdate,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type TxCUD,
  type TxUpdateDoc
} from '@hcengineering/core'
import { ApplyTxMiddleware, TxValidatorMiddleware } from '@hcengineering/middleware'
import platform, { addLocation, PlatformError } from '@hcengineering/platform'
import rating, { ReactionKind, type DocReaction } from '@hcengineering/rating'
import serverCore, { type Middleware } from '@hcengineering/server-core'
import serverRating, { serverRatingId, validateRatings } from '../index'

addLocation(serverRatingId, async () => ({
  default: async () => ({ validator: { ValidateRatings: validateRatings } })
}))

const alice = 'social-alice' as PersonId
const aliceSecond = 'social-alice-second' as PersonId
const bob = 'social-bob' as PersonId

const target = 'issue-1' as Ref<Doc>
const targetClass = 'test:class:Issue' as Ref<Class<Doc>>

function account (uuid: string, socialIds: PersonId[]): Account {
  return {
    uuid: uuid as AccountUuid,
    role: AccountRole.User,
    primarySocialId: socialIds[0],
    socialIds,
    fullSocialIds: []
  }
}

const aliceAccount = account('alice', [alice, aliceSecond])
const bobAccount = account('bob', [bob])
const systemAccount = account(systemAccountUuid, [core.account.System])

type ReactionData = Pick<DocReaction, 'reactionType' | 'value' | 'emoji'>

const emoji = (value: string): ReactionData => ({ reactionType: ReactionKind.Emoji, value: 0, emoji: value })
const star = (value: number): ReactionData => ({ reactionType: ReactionKind.Star, value })

let sequence = 0

function create (
  by: PersonId,
  data: ReactionData,
  attachedTo: Ref<Doc> = target,
  attachedToClass: Ref<Class<Doc>> = targetClass
): TxCreateDoc<DocReaction> {
  const factory = new TxFactory(by)
  const id = `reaction-${sequence++}` as Ref<DocReaction>
  return factory.createTxCollectionCUD<Doc, DocReaction>(
    attachedToClass,
    attachedTo,
    core.space.Workspace,
    '_reactions',
    factory.createTxCreateDoc<DocReaction>(rating.class.DocReaction, core.space.Workspace, data as any, id)
  ) as TxCreateDoc<DocReaction>
}

function stored (by: PersonId, data: ReactionData, override: Record<string, unknown> = {}): DocReaction {
  // Cast allows the legacy null author, which the current type does not describe.
  return { ...TxProcessor.createDoc2Doc(create(by, data)), ...(override as Partial<DocReaction>) }
}

function update (by: PersonId, it: DocReaction, operations: DocumentUpdate<DocReaction>): Tx {
  return new TxFactory(by).createTxUpdateDoc(it._class, it.space, it._id, operations)
}

function remove (by: PersonId, it: DocReaction): Tx {
  return new TxFactory(by).createTxRemoveDoc(it._class, it.space, it._id)
}

class Harness {
  readonly docs = new Map<Ref<Doc>, Doc>()
  readonly queries: Array<Record<string, unknown>> = []
  // Stands for another domain, where the same id is a different document.
  readonly otherDocs = new Map<Ref<Doc>, Doc>()

  private constructor (docs: DocReaction[]) {
    for (const doc of docs) this.docs.set(doc._id, doc)
  }

  private middleware!: Middleware

  static async create (...docs: DocReaction[]): Promise<Harness> {
    const harness = new Harness(docs)
    const next = {
      tx: async (_ctx: MeasureContext, txes: Tx[]) => {
        for (const tx of txes) harness.apply(tx as TxCUD<Doc>)
        return {}
      },
      findAll: async (_ctx: MeasureContext, _class: Ref<Class<Doc>>, query: Record<string, unknown>) => {
        if (_class === rating.class.DocReaction) harness.queries.push(query)
        return [...harness.docs.values()]
          .filter((doc) => doc._class === _class)
          .filter((doc) => Object.entries(query).every(([key, value]) => (doc as any)[key] === value))
      }
    } as unknown as Middleware
    const context: any = {
      hierarchy: {
        hasClass: () => false,
        isDerived: (a: string, b: string) => a === b,
        findDomain: (_class: string) => (_class === rating.class.DocReaction ? 'rating' : 'other')
      },
      modelDb: {
        findAllSync: () => [
          {
            _class: serverCore.class.TxValidator,
            space: core.space.Model,
            modifiedBy: core.account.System,
            validator: serverRating.validator.ValidateRatings,
            objectClass: rating.class.DocReaction,
            includeSystem: true,
            includeDerived: true
          }
        ]
      }
    }
    const validator = await TxValidatorMiddleware.createDerived({} as any, context, next)
    harness.middleware = await ApplyTxMiddleware.create({} as any, context, validator)
    return harness
  }

  private apply (tx: TxCUD<Doc>): void {
    const docs = tx.objectClass === rating.class.DocReaction ? this.docs : this.otherDocs
    if (tx._class === core.class.TxCreateDoc) {
      docs.set(tx.objectId, TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
    } else if (tx._class === core.class.TxRemoveDoc) {
      docs.delete(tx.objectId)
    } else if (tx._class === core.class.TxUpdateDoc) {
      const doc = docs.get(tx.objectId)
      if (doc !== undefined) TxProcessor.updateDoc2Doc(doc, tx as TxUpdateDoc<Doc>)
    }
  }

  async tx (acc: Account, ...txes: Tx[]): Promise<void> {
    const ctx = { contextData: { account: acc } } as unknown as MeasureContext<SessionData>
    // The editor sends single transactions, a batch arrives as an apply.
    const batch = new TxFactory(acc.primarySocialId).createTxApplyIf(
      core.space.Tx,
      undefined,
      [],
      [],
      txes as any,
      'test'
    )
    await this.middleware.tx(ctx, txes.length > 1 ? [batch] : txes)
  }

  async expectRejected (acc: Account, txes: Tx[], check: (error: Error) => void): Promise<void> {
    const state = (): string => JSON.stringify([[...this.docs.values()], [...this.otherDocs.values()]])
    const before = state()
    const error: Error | undefined = await this.tx(acc, ...txes).then(
      () => undefined,
      (err) => err
    )
    expect(error).toBeInstanceOf(Error)
    if (error !== undefined) check(error)
    expect(state()).toBe(before)
  }
}

const duplicate = (error: Error): void => {
  expect(error.message).toContain('Duplicate')
}

const forbidden = (error: Error): void => {
  expect(error).toBeInstanceOf(PlatformError)
  expect((error as PlatformError<any>).status.code).toBe(platform.status.Forbidden)
}

describe('validateRatings reactions', () => {
  describe('one reaction per person', () => {
    it('stores the same emoji from two people', async () => {
      const h = await Harness.create()
      await h.tx(aliceAccount, create(alice, emoji('👍')))
      await h.tx(bobAccount, create(bob, emoji('👍')))
      expect(h.docs.size).toBe(2)
    })

    it('rejects the same emoji from the same person', async () => {
      const h = await Harness.create()
      await h.tx(aliceAccount, create(alice, emoji('👍')))
      await h.expectRejected(aliceAccount, [create(alice, emoji('👍'))], duplicate)
      expect(h.docs.size).toBe(1)
    })

    it('stores another emoji from the same person', async () => {
      const h = await Harness.create(stored(alice, emoji('👍')))
      await h.tx(aliceAccount, create(alice, emoji('🎉')))
      expect(h.docs.size).toBe(2)
    })

    it('recognizes the person by another social id', async () => {
      const h = await Harness.create(stored(aliceSecond, emoji('👍')))
      await h.expectRejected(aliceAccount, [create(alice, emoji('👍'))], duplicate)
    })

    it('uses the author and not the last modifier', async () => {
      const h = await Harness.create(stored(bob, emoji('👍'), { modifiedBy: alice }))
      await h.tx(aliceAccount, create(alice, emoji('👍')))
      await h.expectRejected(bobAccount, [create(bob, emoji('👍'))], duplicate)
    })

    it('allows changes by the author after another person modified the reaction', async () => {
      const own = stored(alice, star(1), { modifiedBy: bob })
      const h = await Harness.create(own)
      await h.tx(aliceAccount, update(alice, own, { value: 0 }))
      expect(h.docs.get(own._id)).toMatchObject({ value: 0, createdBy: alice, modifiedBy: alice })
    })

    it.each([undefined, null])('falls back to the modifier when createdBy is %s', async (createdBy) => {
      const h = await Harness.create(stored(alice, emoji('👍'), { createdBy }))
      await h.expectRejected(aliceAccount, [create(alice, emoji('👍'))], duplicate)
      await h.tx(bobAccount, create(bob, emoji('👍')))
      expect(h.docs.size).toBe(2)
    })

    it('keeps documents apart', async () => {
      const h = await Harness.create(stored(alice, emoji('👍')))
      await h.tx(aliceAccount, create(alice, emoji('👍'), 'issue-2' as Ref<Doc>))
      expect(h.docs.size).toBe(2)
    })

    it('rejects a reaction in the name of somebody else', async () => {
      const h = await Harness.create()
      await h.expectRejected(aliceAccount, [{ ...create(alice, emoji('👍')), createdBy: bob }], forbidden)
    })
  })

  describe('uniqueness queries', () => {
    it('limits star lookups to the same reaction type', async () => {
      const h = await Harness.create()
      await h.tx(aliceAccount, create(alice, star(1)))
      expect(h.queries).toEqual([
        {
          attachedTo: target,
          attachedToClass: targetClass,
          reactionType: ReactionKind.Star
        }
      ])
    })

    it('limits emoji lookups to the same reaction type and emoji', async () => {
      const h = await Harness.create()
      await h.tx(aliceAccount, create(alice, emoji('👍')))
      expect(h.queries).toEqual([
        {
          attachedTo: target,
          attachedToClass: targetClass,
          reactionType: ReactionKind.Emoji,
          emoji: '👍'
        }
      ])
    })

    it('uses the changed emoji and keeps following batch reactions distinct', async () => {
      const own = stored(alice, emoji('👍'))
      const h = await Harness.create(own)
      await h.tx(
        aliceAccount,
        update(alice, own, { value: 0, emoji: '🎉' }),
        create(alice, emoji('🚀'))
      )
      expect(h.queries).toEqual([
        { _id: own._id },
        {
          attachedTo: target,
          attachedToClass: targetClass,
          reactionType: ReactionKind.Emoji,
          emoji: '🎉'
        },
        {
          attachedTo: target,
          attachedToClass: targetClass,
          reactionType: ReactionKind.Emoji,
          emoji: '🚀'
        }
      ])
      expect([...h.docs.values()]).toMatchObject([{ emoji: '🎉' }, { emoji: '🚀' }])
    })
  })

  describe('stars', () => {
    it('allows one star per person, whatever its value', async () => {
      const h = await Harness.create(stored(alice, star(0)))
      await h.expectRejected(aliceAccount, [create(alice, star(1))], duplicate)
      await h.tx(bobAccount, create(bob, star(1)))
      expect(h.docs.size).toBe(2)
    })

    it('switches an own star off and on', async () => {
      const own = stored(alice, star(1))
      const h = await Harness.create(own)
      await h.tx(aliceAccount, update(alice, own, { value: 0 }))
      expect(h.docs.get(own._id)).toMatchObject({ value: 0 })
      await h.tx(aliceAccount, update(aliceSecond, own, { value: 1 }))
      expect(h.docs.get(own._id)).toMatchObject({ value: 1, createdBy: alice })
    })

    it('still switches stars which were stored twice before', async () => {
      const first = stored(alice, star(1))
      const second = stored(alice, star(1))
      const h = await Harness.create(first, second)
      await h.tx(aliceAccount, update(alice, first, { value: 0 }))
      await h.tx(aliceAccount, update(alice, second, { value: 0 }))
      expect([...h.docs.values()]).toMatchObject([{ value: 0 }, { value: 0 }])
    })
  })

  describe('changes', () => {
    it('rejects changing or removing the reaction of somebody else', async () => {
      const foreign = stored(bob, star(1))
      const h = await Harness.create(foreign)
      await h.expectRejected(aliceAccount, [remove(alice, foreign)], forbidden)
      await h.expectRejected(aliceAccount, [update(alice, foreign, { value: 0 })], forbidden)
      const mixin = new TxFactory(alice).createTxMixin(
        foreign._id,
        foreign._class,
        foreign.space,
        'test:mixin:Mixin' as any,
        {}
      )
      await h.expectRejected(aliceAccount, [mixin], forbidden)
    })

    it('rejects giving a reaction to somebody else', async () => {
      const own = stored(alice, star(1))
      const h = await Harness.create(own)
      await h.expectRejected(aliceAccount, [update(alice, own, { value: 1, createdBy: bob } as any)], forbidden)
    })

    it('removes an own reaction and ignores a missing one', async () => {
      const own = stored(aliceSecond, emoji('👍'))
      const h = await Harness.create(own)
      await h.tx(aliceAccount, remove(alice, own))
      expect(h.docs.size).toBe(0)
      await h.tx(aliceAccount, remove(alice, own))
    })

    it('rejects a change to an emoji the person already uses', async () => {
      const own = stored(alice, emoji('👍'))
      const h = await Harness.create(own, stored(alice, emoji('🎉')), stored(bob, emoji('🚀')))
      await h.expectRejected(aliceAccount, [update(alice, own, { value: 0, emoji: '🎉' })], duplicate)
      await h.tx(aliceAccount, update(alice, own, { value: 0, emoji: '🚀' }))
      expect(h.docs.get(own._id)).toMatchObject({ emoji: '🚀' })
    })

    it('leaves the system account free', async () => {
      const first = stored(alice, star(1))
      const second = stored(bob, emoji('👍'))
      const h = await Harness.create(first, second)
      await h.tx(systemAccount, update(core.account.System, first, { value: 0 }), remove(core.account.System, second))
      expect([...h.docs.values()]).toMatchObject([{ value: 0, createdBy: alice }])
      await h.tx(systemAccount, create(bob, emoji('👍')))
      expect(h.docs.size).toBe(2)
    })
  })

  describe('batches', () => {
    it('keeps documents of another domain with the same id apart', async () => {
      const foreign = stored(bob, star(1))
      const own = stored(alice, star(1))
      const h = await Harness.create(foreign, own)
      const factory = new TxFactory(alice)
      const createOther = (id: Ref<Doc>): Tx => factory.createTxCreateDoc(targetClass, core.space.Workspace, {}, id)
      const removeOther = (id: Ref<Doc>): Tx => factory.createTxRemoveDoc(targetClass, core.space.Workspace, id)

      await h.expectRejected(aliceAccount, [createOther(foreign._id), remove(alice, foreign)], forbidden)
      await h.expectRejected(aliceAccount, [createOther(foreign._id), update(alice, foreign, { value: 0 })], forbidden)
      await h.expectRejected(aliceAccount, [removeOther(foreign._id), remove(alice, foreign)], forbidden)

      await h.tx(aliceAccount, createOther(own._id), removeOther(own._id), update(alice, own, { value: 0 }))
      expect(h.docs.get(own._id)).toMatchObject({ value: 0 })
      expect(h.docs.get(foreign._id)).toMatchObject({ value: 1 })
    })

    it('follows several changes of one reaction', async () => {
      const h = await Harness.create()
      const added = create(alice, star(1))
      const own = TxProcessor.createDoc2Doc(added)
      await h.tx(aliceAccount, added, update(alice, own, { value: 0 }), update(alice, own, { value: 1 }))
      expect([...h.docs.values()]).toMatchObject([{ _id: own._id, value: 1 }])
      await h.expectRejected(aliceAccount, [remove(alice, own), update(alice, own, { value: 0 })], (error) => {
        expect(error.message).toContain('Reaction not found.')
      })
      await h.tx(aliceAccount, update(alice, own, { value: 0 }), remove(alice, own))
      expect(h.docs.size).toBe(0)
    })

    it('replaces a reaction in one batch', async () => {
      const own = stored(alice, emoji('👍'))
      const h = await Harness.create(own)
      const next = create(alice, emoji('👍'))
      await h.tx(aliceAccount, remove(alice, own), next)
      expect([...h.docs.keys()]).toEqual([next.objectId])
    })

    it('rejects adding the same reaction twice in one batch', async () => {
      const h = await Harness.create()
      await h.expectRejected(aliceAccount, [create(alice, emoji('👍')), create(alice, emoji('👍'))], duplicate)
    })

    it('uses the emoji changed earlier in the batch', async () => {
      const own = stored(alice, emoji('👍'))
      const h = await Harness.create(own)
      const change = update(alice, own, { value: 0, emoji: '🎉' })
      await h.expectRejected(aliceAccount, [change, create(alice, emoji('🎉'))], duplicate)
      await h.tx(aliceAccount, change, create(alice, emoji('👍')))
      expect(h.docs.size).toBe(2)
    })
  })
})
