// SPDX-License-Identifier: EPL-2.0

import type { DateNotationFormat } from '@hcengineering/core'

export const GANTT_COMPACT_DATE_WIDTH: Record<DateNotationFormat, number> = {
  regional: 110,
  iso: 144
}

export const GANTT_TODAY_LABEL_WIDTH: Record<DateNotationFormat, number> = {
  regional: 44,
  iso: 56
}

export const GANTT_WEEK_DATE_MIN_WIDTH: Record<DateNotationFormat, number> = {
  regional: 80,
  iso: 120
}
