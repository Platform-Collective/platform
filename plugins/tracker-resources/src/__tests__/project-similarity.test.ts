// SPDX-License-Identifier: EPL-2.0

import { findSimilarProjects, getProjectMatchKeys, HIGH_PROJECT_SIMILARITY } from '../project-similarity'

const controlling = { name: 'Controlling Ops', identifier: 'CNTRL' }

describe('similar projects', () => {
  it.each(['Ops Controlling', '2027 Ops / Cöntrôlling', 'Ops Controllng'])('recognizes %s as a high match', (name) => {
    const [match] = findSimilarProjects(getProjectMatchKeys([controlling]), name, 'FINC')
    expect(match?.project).toEqual(controlling)
    expect(match?.score).toBeGreaterThanOrEqual(HIGH_PROJECT_SIMILARITY)
  })

  it('folds Polish diacritics and German sharp s', () => {
    const project = { name: 'Straße Łódź', identifier: 'ROAD' }
    expect(findSimilarProjects(getProjectMatchKeys([project]), 'LODZ STRASSE', '')[0]?.score).toBe(1)
  })

  it('ranks an exact identifier above partial identifiers', () => {
    const exact = { name: 'Operations', identifier: 'CNTR' }
    const matches = findSimilarProjects(getProjectMatchKeys([controlling, exact]), 'Unrelated title', 'cntr')
    expect(matches.map(({ project }) => project)).toEqual([exact, controlling])
    expect(matches[1].score).toBeLessThan(HIGH_PROJECT_SIMILARITY)
  })

  it('retains numeric-only titles for exact matches', () => {
    const project = { name: '20301231', identifier: 'YEAR' }
    expect(findSimilarProjects(getProjectMatchKeys([project]), '20301231', 'DATE')[0]?.score).toBe(1)
  })

  it.each([
    ['Budget 2027', 'Budget 2028'],
    ['2027 Budget', '2028 Budget'],
    ['Budget Q1 2027', 'Budget Q2 2027']
  ])('lists %s for %s without treating the series as a duplicate', (existing, name) => {
    const project = { name: existing, identifier: 'FIN' }
    const [match] = findSimilarProjects(getProjectMatchKeys([project]), name, 'NEXT')
    expect(match?.project).toEqual(project)
    expect(match?.score).toBeLessThan(HIGH_PROJECT_SIMILARITY)
  })

  it('still treats the same name with the same number as a duplicate', () => {
    const candidates = getProjectMatchKeys([{ name: 'Budget 2027', identifier: 'FIN' }])
    expect(findSimilarProjects(candidates, 'budget 2027', 'NEXT')[0]?.score).toBe(1)
  })

  it('ignores leading zeros in numbers', () => {
    const candidates = getProjectMatchKeys([{ name: 'Rollout wave 1', identifier: 'ROLL' }])
    const [match] = findSimilarProjects(candidates, 'Rollout wave 01', '')
    expect(match?.score).toBeGreaterThanOrEqual(HIGH_PROJECT_SIMILARITY)
  })

  it('reads each project once, however often the title changes', () => {
    const readName = jest.fn(() => 'Controlling Ops')
    const project = {
      get name () {
        return readName()
      },
      identifier: 'CNTRL'
    }
    const candidates = getProjectMatchKeys([project])
    const reads = readName.mock.calls.length
    for (const title of ['O', 'Op', 'Ops', 'Ops Controlling']) findSimilarProjects(candidates, title, '')
    expect(readName).toHaveBeenCalledTimes(reads)
  })

  it('ignores unrelated projects and noisy short partial input', () => {
    expect(findSimilarProjects(getProjectMatchKeys([controlling]), 'Finance', 'CO')).toEqual([])
    expect(findSimilarProjects(getProjectMatchKeys([controlling]), '2027', '')).toEqual([])
  })
})
