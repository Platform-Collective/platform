// SPDX-License-Identifier: EPL-2.0

import { encodeDueDateFilter, parseDueDateFilter, type DueDateFilter } from './issue-due-filter'

export function readIssueDueSelection (
  query: Record<string, string | null | undefined> | undefined
): DueDateFilter | undefined {
  return (
    parseDueDateFilter(query?.issueDueRange) ?? (query?.issueDueThisWeek === '1' ? { kind: 'thisWeek' } : undefined)
  )
}

export function writeIssueDueSelection (
  query: Record<string, string | null> | undefined,
  selection: DueDateFilter | undefined
): Record<string, string | null> {
  const next = { ...query }
  delete next.issueDueRange
  delete next.issueDueThisWeek
  if (selection !== undefined) next.issueDueRange = encodeDueDateFilter(selection)
  return next
}
