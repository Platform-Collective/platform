// SPDX-License-Identifier: EPL-2.0

import { getObjectValue, type Doc } from '@hcengineering/core'

/** Move rows without a value for the sort key to the end and keep the order of all other rows. */
export function moveEmptyValuesLast<T extends Doc> (objects: T[], key: string): T[] {
  const isEmpty = (object: T): boolean => (getObjectValue(key, object) ?? '') === ''
  return [...objects.filter((object) => !isEmpty(object)), ...objects.filter(isEmpty)]
}
