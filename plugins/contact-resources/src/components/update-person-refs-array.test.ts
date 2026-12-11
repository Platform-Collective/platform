// SPDX-License-Identifier: EPL-2.0

import contact, { type Person } from '@hcengineering/contact'
import core, { type Doc, type Ref, type TxOperations } from '@hcengineering/core'
import { updateAllRefs } from './update-person-refs'

jest.mock('@hcengineering/presentation', () => ({
  updateAttribute: jest.requireActual('@hcengineering/core').updateAttribute
}))

describe('updateAllRefs array references', () => {
  it.each([false, true])('preserves other members and their order (mixin: %s)', async (mixin) => {
    const source = 'source' as Ref<Person>
    const target = 'target' as Ref<Person>
    const third = 'third' as Ref<Person>
    const cls = 'test:class:Event' as Ref<Doc>
    const attrClass = mixin ? 'test:mixin:Members' : cls
    const attribute = {
      name: 'members',
      attributeOf: attrClass,
      type: { _class: core.class.ArrOf, of: { _class: core.class.RefTo, to: contact.class.Person } }
    }
    const doc: Record<string, unknown> = { _id: 'event', _class: cls, space: 'space' }
    const data = mixin ? { members: [third, source, target] } : doc
    if (mixin) doc[attrClass] = data
    else doc.members = [third, source, target]
    const hierarchy = {
      getAncestors: () => [contact.class.Person],
      getBaseClass: () => contact.class.Person,
      getDescendants: () => [cls],
      isDerived: (actual: string, expected: string) => actual === expected,
      isMixin: () => mixin,
      findDomain: () => 'domain',
      as: (object: Record<string, unknown>) => object[attrClass]
    }
    const client = {
      getHierarchy: () => hierarchy,
      findAll: async (queryClass: string, query: Record<string, unknown>) => {
        if (queryClass === core.class.Attribute) return query['type._class'] === core.class.ArrOf ? [attribute] : []
        return (data.members as string[]).includes(source) ? [doc] : []
      },
      apply: () => ({
        txes: [{}],
        getHierarchy: () => hierarchy,
        update: async (
          _doc: unknown,
          update: {
            $pull?: { members: { $in: string[] } }
            $push?: { members: { $each: string[] } }
            members?: string[]
          }
        ) => {
          if (update.$pull !== undefined) {
            const removed = update.$pull.members.$in
            data.members = (data.members as string[]).filter((item) => !removed.includes(item))
          } else if (update.$push !== undefined) {
            data.members = [...update.$push.members.$each, ...(data.members as string[])]
          } else {
            data.members = update.members
          }
        },
        updateMixin: async (
          _id: unknown,
          _class: unknown,
          _space: unknown,
          _mixin: unknown,
          update: Record<string, unknown>
        ) => {
          data.members = update.members
        },
        commit: async () => ({})
      })
    }
    await updateAllRefs(client as unknown as TxOperations, { _id: source }, { _id: target })
    expect(data.members).toEqual([third, target])
  })
})
