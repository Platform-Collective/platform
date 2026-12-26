// SPDX-License-Identifier: EPL-2.0

import core, { type Doc } from '@hcengineering/core'
import type { AttributeModel } from '@hcengineering/view'

export function joinTablePresenterProps (
  attribute: AttributeModel,
  object: Doc,
  readonly: boolean,
  editable: boolean,
  presenterProps: Record<string, unknown>,
  passRowObject: boolean
): Record<string, unknown> {
  const readonlyParams =
    readonly || (attribute?.attribute?.readonly ?? false)
      ? {
          readonly: true,
          editable: false,
          disabled: true
        }
      : {
          readonly: !editable,
          editable
        }
  const rowProps = passRowObject ? { object } : {}
  if (attribute.collectionAttr || attribute.attribute?.type?._class === core.class.TypeIdentifier) {
    return { object, ...attribute.props, ...presenterProps, ...readonlyParams }
  }
  if (attribute.attribute?.type._class === core.class.EnumOf) {
    return { ...rowProps, ...attribute.props, ...presenterProps, type: attribute.attribute.type, ...readonlyParams }
  }
  return { ...rowProps, ...attribute.props, ...presenterProps, space: object.space, ...readonlyParams }
}
