// SPDX-License-Identifier: EPL-2.0

import type { IntlString } from '@hcengineering/platform'
import type { DueDateFilter, DueDatePreset } from '../../issue-due-filter'
import tracker from '../../plugin'

export const dueDatePresetLabels: Record<DueDatePreset, IntlString> = {
  overdue: tracker.string.FilterDueOverdue,
  today: tracker.string.FilterDueToday,
  overdueAndToday: tracker.string.FilterDueOverdueAndToday,
  next3Days: tracker.string.FilterDueNext3Days,
  thisWeek: tracker.string.FilterDueThisWeek,
  next7Days: tracker.string.FilterDueNext7Days,
  next14Days: tracker.string.FilterDueNext14Days,
  thisMonth: tracker.string.FilterDueThisMonth,
  undated: tracker.string.FilterDueUndated
}

export function dueDateFilterLabel (filter: DueDateFilter): IntlString {
  return filter.kind === 'absolute' || filter.kind === 'relative'
    ? tracker.string.FilterDueCustom
    : dueDatePresetLabels[filter.kind]
}
