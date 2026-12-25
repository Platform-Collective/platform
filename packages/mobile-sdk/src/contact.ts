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

import type {
  AccountUuid,
  AttachedDoc,
  BasePerson,
  Blob,
  Class,
  Collection,
  Doc,
  PersonId,
  Ref,
  SocialId,
  Space,
  Timestamp
} from '@hcengineering/core'
import { type Plugin, plugin } from '@hcengineering/platform'

/**
 * Mirrors `AvatarType` of `@hcengineering/contact`.
 * @public
 */
export enum AvatarType {
  COLOR = 'color',
  IMAGE = 'image',
  GRAVATAR = 'gravatar',

  EXTERNAL = 'external'
}

/**
 * @public
 */
export interface AvatarInfo extends Doc {
  avatarType: AvatarType
  avatar?: Ref<Blob> | null
  avatarProps?: {
    color?: string
    colorPalette?: 'avatar' | 'platform'
    url?: string
  }
}

/**
 * @public
 */
export interface Contact extends Doc, AvatarInfo {
  name: string
  attachments?: number
  comments?: number
  channels?: number
  city?: string
}

/**
 * @public
 */
export interface SocialIdentity extends SocialId, AttachedDoc {
  _id: Ref<this> & PersonId
  attachedTo: Ref<Person>
  attachedToClass: Ref<Class<Person>>
}

/**
 * @public
 */
export interface Person extends Contact, BasePerson {
  birthday?: Timestamp | null
  socialIds?: Collection<SocialIdentity>
  // A card in the web client; the SDK does not know card types.
  profile?: Ref<Doc>
}

/**
 * @public
 */
export interface Employee extends Person {
  active: boolean
  role?: 'USER' | 'GUEST' // Informational only
  statuses?: number
  position?: string | null
  personUuid?: AccountUuid
  timezone?: string
}

/**
 * @public
 */
export interface PersonSpace extends Space {
  person: Ref<Person>
}

/**
 * @public
 */
export const contactId = 'contact' as Plugin

/**
 * @public
 */
export const contact = plugin(contactId, {
  class: {
    Contact: '' as Ref<Class<Contact>>,
    Person: '' as Ref<Class<Person>>,
    PersonSpace: '' as Ref<Class<PersonSpace>>,
    SocialIdentity: '' as Ref<Class<SocialIdentity>>
  },
  mixin: {
    Employee: '' as Ref<Class<Employee>>
  }
})
