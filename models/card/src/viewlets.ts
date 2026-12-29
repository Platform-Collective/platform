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

import { type MasterTag } from '@hcengineering/card'
import { type Ref } from '@hcengineering/core'
import { type Viewlet } from '@hcengineering/view'
import card from './plugin'

export type SystemTypeViewletKind = 'Table' | 'List' | 'Grid'

const systemTypeViewletKinds: SystemTypeViewletKind[] = ['Table', 'List', 'Grid']

/**
 * Stable id of a viewlet the model defines for a system card type.
 *
 * Every pod builds the model on its own, so a generated id would differ between the workspace
 * service and the transactor, and an update one of them stores would point at nothing in the other.
 */
export function systemTypeViewletId (type: Ref<MasterTag>, kind: SystemTypeViewletKind): Ref<Viewlet> {
  return `${type}_${kind}Viewlet` as Ref<Viewlet>
}

/**
 * A card viewlet defined by the model, as opposed to one created in a workspace.
 *
 * Model viewlets are complete as built and the upgrade must leave them alone: a stored update
 * would freeze today's configuration over every later model change. Only ids the model is known
 * to assign match, so a workspace viewlet is still upgraded whatever its id looks like.
 */
export function isModelViewlet (viewlet: Pick<Viewlet, '_id' | 'attachTo'>): boolean {
  const baseViewlets: Array<Ref<Viewlet>> = [
    card.viewlet.CardTable,
    card.viewlet.CardList,
    card.viewlet.CardChildList,
    card.viewlet.CardFeed,
    card.viewlet.CardRelationshipTable,
    card.viewlet.CardGrid
  ]
  if (baseViewlets.includes(viewlet._id)) return true
  return systemTypeViewletKinds.some((kind) => systemTypeViewletId(viewlet.attachTo, kind) === viewlet._id)
}
