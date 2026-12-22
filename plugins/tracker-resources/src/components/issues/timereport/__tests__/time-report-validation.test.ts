// SPDX-License-Identifier: EPL-2.0

import { isValidTimeSpendReportValue } from '../time-report-validation'

describe('isValidTimeSpendReportValue', () => {
  it('accepts positive finite values', () => {
    expect(isValidTimeSpendReportValue(0.25)).toBe(true)
    expect(isValidTimeSpendReportValue(1)).toBe(true)
  })

  it('rejects zero and negative values for new and edited reports', () => {
    expect(isValidTimeSpendReportValue(0)).toBe(false)
    expect(isValidTimeSpendReportValue(-0.25)).toBe(false)
    expect(isValidTimeSpendReportValue(-1)).toBe(false)
  })

  it('rejects empty and non-finite values', () => {
    expect(isValidTimeSpendReportValue(undefined)).toBe(false)
    expect(isValidTimeSpendReportValue(NaN)).toBe(false)
    expect(isValidTimeSpendReportValue(Infinity)).toBe(false)
    expect(isValidTimeSpendReportValue(-Infinity)).toBe(false)
  })
})
