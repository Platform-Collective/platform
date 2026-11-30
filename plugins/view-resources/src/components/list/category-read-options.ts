// SPDX-License-Identifier: EPL-2.0

import type { Doc, DocumentQuery, FindOptions } from '@hcengineering/core'

export function getCategoryReadOptions (query: DocumentQuery<Doc>, options: FindOptions<Doc>): FindOptions<Doc> {
  const { lookup, sort, ...readOptions } = options
  return readOptions
}
