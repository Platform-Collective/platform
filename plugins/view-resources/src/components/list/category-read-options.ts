// SPDX-License-Identifier: EPL-2.0

import { shouldShowArchived, type Doc, type DocumentQuery, type FindOptions } from '@hcengineering/core'

export function getCategoryReadOptions (query: DocumentQuery<Doc>, options: FindOptions<Doc>): FindOptions<Doc> {
  const { lookup, sort, ...readOptions } = options
  return { ...readOptions, showArchived: shouldShowArchived(query, options) }
}
