// SPDX-License-Identifier: EPL-2.0

import core, { ClassifierKind, type Class, type Doc, type Ref } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'

import { type ClassLookup, resolveClassRefs } from '../components/ClassRefPresenter.svelte.helpers'

function lookup (labels: string[]): ClassLookup {
  const classes = new Map<string, Class<Doc>>()
  for (const label of labels) {
    const _id = `card:types:${label}` as Ref<Class<Doc>>
    classes.set(_id, {
      _id,
      _class: core.class.Class,
      space: core.space.Model,
      modifiedOn: 0,
      modifiedBy: core.account.System,
      kind: ClassifierKind.CLASS,
      label: label as IntlString,
      extends: core.class.Doc
    })
  }
  return {
    findObject: <T extends Doc> (_id: Ref<T>): T | undefined => {
      // A single-object lookup never matches an array key; the previous presenter threw here.
      if (typeof _id !== 'string') throw new Error(`ObjectNotFound ${JSON.stringify({ _id })}`)
      return classes.get(_id) as T | undefined
    }
  }
}

describe('resolveClassRefs', () => {
  const model = lookup(['File', 'Document'])
  const types = ['card:types:File', 'card:types:Document'] as Array<Ref<Class<Doc>>>

  it('resolves an array of class references, as passed for ArrOf(TypeRef(MasterTag))', () => {
    expect(resolveClassRefs(model, types).map((it) => it.label)).toEqual(['File', 'Document'])
  })

  it('resolves a single class reference', () => {
    expect(resolveClassRefs(model, types[0]).map((it) => it.label)).toEqual(['File'])
  })

  it('lists a repeated class reference once', () => {
    const result = resolveClassRefs(model, [types[0], types[1], types[0]])
    expect(result.map((it) => it._id)).toEqual(types)
  })

  it('skips references missing from the model', () => {
    const missing = 'card:types:Missing' as Ref<Class<Doc>>
    expect(resolveClassRefs(model, [missing, types[1]]).map((it) => it.label)).toEqual(['Document'])
    expect(resolveClassRefs(model, missing)).toEqual([])
    expect(resolveClassRefs(model, undefined)).toEqual([])
  })
})
