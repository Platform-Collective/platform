// SPDX-License-Identifier: EPL-2.0

import core, {
  type AnyAttribute,
  type AttachedDoc,
  type Class,
  type Collection,
  type Doc,
  type Hierarchy,
  type Ref
} from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import tags from './plugin'

function isCollection (type: AnyAttribute['type'] | undefined): type is Collection<AttachedDoc> {
  return type?._class === core.class.Collection
}

export function getTagLabel (hierarchy: Hierarchy, targetClass: Ref<Class<Doc>>): IntlString {
  const attribute = hierarchy.findAttribute(targetClass, 'labels')
  const itemLabel = isCollection(attribute?.type) ? attribute.type.itemLabel : undefined
  return itemLabel ?? attribute?.label ?? tags.string.Tags
}

export function getTagDialogLabel (label: string, language: string): string {
  // English dialog phrases need lowercase standalone labels; other locales keep their language-specific catalog casing.
  return language === 'en' ? label.toLowerCase() : label
}
