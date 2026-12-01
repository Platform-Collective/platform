// SPDX-License-Identifier: EPL-2.0

import { findSimilarProjects, HIGH_PROJECT_SIMILARITY } from '../project-similarity'

const controlling = { name: 'Controlling Ops', identifier: 'CNTRL' }

describe('similar projects', () => {
  it.each(['Ops Controlling', '42-1000.02_Ops / Cöntrôlling', 'Ops Controllng'])(
    'recognizes %s as a high match',
    (name) => {
      const [match] = findSimilarProjects([controlling], name, 'FINC')
      expect(match?.project).toEqual(controlling)
      expect(match?.score).toBeGreaterThanOrEqual(HIGH_PROJECT_SIMILARITY)
    }
  )

  it('folds Polish diacritics and German sharp s', () => {
    const project = { name: 'Straße Łódź', identifier: 'ROAD' }
    expect(findSimilarProjects([project], 'LODZ STRASSE', '')[0]?.score).toBe(1)
  })

  it('ranks an exact identifier above partial identifiers', () => {
    const exact = { name: 'Operations', identifier: 'CNTR' }
    const matches = findSimilarProjects([controlling, exact], 'Unrelated title', 'cntr')
    expect(matches.map(({ project }) => project)).toEqual([exact, controlling])
    expect(matches[1].score).toBeLessThan(HIGH_PROJECT_SIMILARITY)
  })

  it('retains numeric-only titles for exact matches', () => {
    const project = { name: '20301231', identifier: 'YEAR' }
    expect(findSimilarProjects([project], '20301231', 'DATE')[0]?.score).toBe(1)
  })

  it('ignores unrelated projects and noisy short partial input', () => {
    expect(findSimilarProjects([controlling], 'Finance', 'CO')).toEqual([])
    expect(findSimilarProjects([controlling], '42-1000.02_', '')).toEqual([])
  })
})
