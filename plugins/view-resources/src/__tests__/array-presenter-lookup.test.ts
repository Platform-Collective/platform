// SPDX-License-Identifier: EPL-2.0

import core, {
  ClassifierKind,
  Hierarchy,
  ModelDb,
  TxFactory,
  type Class,
  type Client,
  type Doc,
  type Obj,
  type Ref
} from '@hcengineering/core'
import { addLocation, type IntlString, type Plugin } from '@hcengineering/platform'
import type { AnyComponent } from '@hcengineering/ui'
import view from '@hcengineering/view'
import type * as ViewUtils from '../utils'

// The presentation package does not load under Jest. Only the classification of the attribute type
// comes from here; the lookup under test, the hierarchy and its mixin proxies are the real ones.
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: {},
  // utils.ts creates a query while the module is loaded.
  createQuery: () => ({ query: () => {}, unsubscribe: () => {} }),
  getAttributePresenterClass: (_hierarchy: unknown, type: { of: { _class: Ref<Class<Doc>> } }) => ({
    attrClass: type.of._class,
    category: 'array'
  })
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: {},
  // utils.ts subscribes to it while the module is loaded.
  resolvedLocationStore: { subscribe: () => () => {} }
}))

const ownerWithArray = 'test:class:OwnerWithArray' as Ref<Class<Doc>>
const typeWithArray = 'test:class:TypeWithArray' as Ref<Class<Doc>>

const presenter = 'test:component:Presenter' as AnyComponent
const arrayPresenter = 'test:component:ArrayPresenter' as AnyComponent

function createHierarchy (): Hierarchy {
  const txFactory = new TxFactory(core.account.System)
  const hierarchy = new Hierarchy()
  const createClass = (_id: Ref<Class<Obj>>, data: { extends?: Ref<Class<Obj>>, kind?: ClassifierKind }): void => {
    hierarchy.tx(
      txFactory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { kind: ClassifierKind.CLASS, label: 'Fixture' as IntlString, ...data },
        _id
      )
    )
  }
  createClass(core.class.Obj, {})
  createClass(core.class.Doc, { extends: core.class.Obj })
  createClass(core.class.Class, { extends: core.class.Doc })
  createClass(core.class.Attribute, { extends: core.class.Doc })
  createClass(view.class.AttrPresenter, { extends: core.class.Doc })
  createClass(view.mixin.AttributePresenter, { extends: core.class.Class, kind: ClassifierKind.MIXIN })

  createClass(ownerWithArray, { extends: core.class.Doc })
  createClass(typeWithArray, { extends: core.class.Doc })
  hierarchy.tx(
    txFactory.createTxCreateDoc(core.class.Attribute, core.space.Model, {
      name: 'items',
      label: 'Items' as IntlString,
      attributeOf: ownerWithArray,
      type: { _class: core.class.ArrOf, of: { _class: typeWithArray } }
    })
  )
  hierarchy.tx(
    txFactory.createTxMixin(typeWithArray, core.class.Class, core.space.Model, view.mixin.AttributePresenter, {
      presenter,
      arrayPresenter
    })
  )
  return hierarchy
}

function createClient (hierarchy: Hierarchy): Client {
  const model = new ModelDb(hierarchy)
  const client: Pick<Client, 'getModel' | 'getHierarchy'> = { getModel: () => model, getHierarchy: () => hierarchy }
  return client as Client
}

let findAttributePresenter: typeof ViewUtils.findAttributePresenter
let getPresenter: typeof ViewUtils.getPresenter

beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {} })
  ;({ findAttributePresenter, getPresenter } = await import('../utils'))
})

afterAll(() => {
  Reflect.deleteProperty(globalThis, 'localStorage')
})

describe('findAttributePresenter of an array attribute', () => {
  const client = createClient(createHierarchy())
  const lookup = (owner: Ref<Class<Doc>>): AnyComponent | undefined =>
    findAttributePresenter(client, owner, 'items', view.mixin.AttributePresenter, 'array')

  it('uses the single presenter for filter options and the array presenter for columns', () => {
    expect(findAttributePresenter(client, ownerWithArray, 'items', view.mixin.AttributePresenter, 'attribute')).toBe(
      presenter
    )
    expect(lookup(ownerWithArray)).toBe(arrayPresenter)
    expect(findAttributePresenter(client, ownerWithArray, 'items', view.mixin.AttributePresenter)).toBe(arrayPresenter)
  })

  it('resolves the filter and column components for the same array field', async () => {
    const singleComponent = jest.fn()
    const arrayComponent = jest.fn()
    addLocation('test' as Plugin, async () => ({
      default: async () => ({ component: { Presenter: singleComponent, ArrayPresenter: arrayComponent } })
    }))
    const key = { key: 'items' }
    const filter = await getPresenter(client, ownerWithArray, key, key, undefined, false, 'attribute')
    const column = await getPresenter(client, ownerWithArray, key, key)

    expect(filter.presenter).toBe(singleComponent)
    expect(column.presenter).toBe(arrayComponent)
  })
})
