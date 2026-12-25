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

import type { Class, Doc, Ref } from '@hcengineering/core'
import { type Plugin, plugin } from '@hcengineering/platform'

/**
 * Mirrors `Preference` of `@hcengineering/preference`.
 * @public
 */
export interface Preference extends Doc {
  attachedTo: string
}

/**
 * @public
 */
export const preferenceId = 'preference' as Plugin

/**
 * @public
 */
export const preference = plugin(preferenceId, {
  class: {
    Preference: '' as Ref<Class<Preference>>
  }
})
