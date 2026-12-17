// SPDX-License-Identifier: EPL-2.0

import { withDisplayNameFallback } from './employee-search'

describe('withDisplayNameFallback', () => {
  it('does not run the displayName queries when the name queries found results', async () => {
    const fallback = jest.fn(async () => ['legacy'])
    expect(await withDisplayNameFallback(['current'], fallback)).toEqual(['current'])
    expect(fallback).not.toHaveBeenCalled()
  })

  it('runs the displayName queries when the name queries found nobody', async () => {
    const fallback = jest.fn(async () => ['legacy'])
    expect(await withDisplayNameFallback([], fallback)).toEqual(['legacy'])
    expect(fallback).toHaveBeenCalledTimes(1)
  })
})
