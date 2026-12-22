// SPDX-License-Identifier: EPL-2.0

export function isValidTimeSpendReportValue (value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0
}
