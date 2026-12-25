//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, { type Class, type Doc, type Ref, type TxCreateDoc } from '@hcengineering/core'
import { type SystemTypeViewletKind, systemTypeViewletId } from '@hcengineering/model-card'
import buildModel from '../index'

jest.mock('@hcengineering/model-card', () => jest.requireActual('../../../card/src'))
jest.mock('@hcengineering/model-contact', () => jest.requireActual('../../../contact/src'))
jest.mock('@hcengineering/model-chat', () => jest.requireActual('../../../chat/src'))
jest.mock('@hcengineering/model-communication', () => jest.requireActual('../../../communication/src'))

interface ViewletDoc extends Doc {
  attachTo: Ref<Class<Doc>>
  config: Array<string | { key: string }>
}

const viewletClass = 'view:class:Viewlet' as Ref<Class<ViewletDoc>>
const viewletId = (type: Ref<Class<Doc>>, kind: SystemTypeViewletKind): Ref<Doc> => systemTypeViewletId(type, kind)

const kinds: SystemTypeViewletKind[] = ['Table', 'List', 'Grid']

// The upgrade leaves model defined viewlets alone, so nothing adds a column the model forgot.
it('shows every own attribute of a system card type in its model viewlets', () => {
  const builder = buildModel()
  const viewlets = builder
    .getTxes()
    .filter(
      (tx): tx is TxCreateDoc<ViewletDoc> =>
        tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === viewletClass
    )
  const systemTypes = viewlets
    .filter((tx) => tx.objectId === viewletId(tx.attributes.attachTo, 'Table'))
    .map((tx) => tx.attributes.attachTo)

  expect(systemTypes.length).toBeGreaterThan(0)

  const missing: string[] = []
  for (const type of systemTypes) {
    const ownAttributes = Array.from(builder.hierarchy.getOwnAttributes(type).keys())
    for (const kind of kinds) {
      const viewlet = viewlets.find((tx) => tx.objectId === viewletId(type, kind))
      if (viewlet === undefined) {
        missing.push(`${type}: no ${kind} viewlet`)
        continue
      }
      const columns = new Set(
        viewlet.attributes.config.map((column) => (typeof column === 'string' ? column : column.key))
      )
      for (const name of ownAttributes) {
        if (!columns.has(name)) missing.push(`${type}: ${kind} viewlet has no column for "${name}"`)
      }
    }
  }

  expect(missing).toEqual([])
})
