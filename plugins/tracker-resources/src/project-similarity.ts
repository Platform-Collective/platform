// SPDX-License-Identifier: EPL-2.0

interface ProjectIdentity {
  name: string
  identifier: string
}

/** Match keys of a project. They only change with the project itself, not with the text being typed. */
export interface ProjectMatchKeys<T> {
  project: T
  title: string
  numbers: string
  identifier: string
}

export const HIGH_PROJECT_SIMILARITY = 0.9
// Projects of a series are worth showing, but creating the next one is no mistake to confirm.
const SERIES_SIMILARITY = 0.8

const MIN_TITLE_LENGTH = 4
const MAX_TITLE_LENGTH = 160
const MIN_IDENTIFIER_LENGTH = 3
const MAX_MATCHES = 3

function fold (value: string): string {
  return value
    .slice(0, MAX_TITLE_LENGTH)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('ß', 'ss')
    .replaceAll('ł', 'l')
}

// Leading numeric codes such as years are ignored, unless the title has no other words.
export function projectTitleKey (name: string): string {
  const words = fold(name).match(/[\p{L}\p{N}]+/gu) ?? []
  const firstWord = words.findIndex((word) => !/^\p{N}+$/u.test(word))
  return words.slice(Math.max(0, firstWord)).sort().join(' ')
}

// "Budget 2027" and "Budget 2028" differ only here. Leading zeros are ignored, so "Phase 01" equals "Phase 1".
function projectNumbersKey (name: string): string {
  const numbers = fold(name).match(/\p{N}+/gu) ?? []
  return numbers
    .map((value) => value.replace(/^0+(?=.)/, ''))
    .sort()
    .join(' ')
}

function identifierKey (identifier: string): string {
  return fold(identifier).replace(/[^\p{L}\p{N}]+/gu, '')
}

function editSimilarity (left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i++) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= right.length; j++) {
      const above = row[j]
      row[j] = Math.min(row[j - 1] + 1, above + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return 1 - row[right.length] / Math.max(left.length, right.length)
}

function titleScore (query: string, candidate: string): number {
  if (query === '' || candidate === '') return 0
  if (query === candidate) return 1
  const shortestLength = Math.min(query.length, candidate.length)
  if (shortestLength < MIN_TITLE_LENGTH) return 0
  if (Math.abs(query.length - candidate.length) > Math.max(query.length, candidate.length) * 0.25) return 0
  return editSimilarity(query, candidate)
}

function identifierScore (query: string, candidate: string): number {
  if (query === '' || candidate === '') return 0
  if (query === candidate) return 1
  if (Math.min(query.length, candidate.length) < MIN_IDENTIFIER_LENGTH) return 0
  if (candidate.startsWith(query)) return 0.8
  return editSimilarity(query, candidate) >= 0.75 ? 0.8 : 0
}

export function getProjectMatchKeys<T extends ProjectIdentity> (projects: T[]): Array<ProjectMatchKeys<T>> {
  return projects.map((project) => ({
    project,
    title: projectTitleKey(project.name),
    numbers: projectNumbersKey(project.name),
    identifier: identifierKey(project.identifier)
  }))
}

export function findSimilarProjects<T extends ProjectIdentity> (
  candidates: Array<ProjectMatchKeys<T>>,
  title: string,
  identifier: string
): Array<{ project: T, score: number }> {
  const titleKey = projectTitleKey(title)
  const numbersKey = projectNumbersKey(title)
  const idKey = identifierKey(identifier)
  return candidates
    .map((candidate) => {
      const isSeries = numbersKey !== '' && candidate.numbers !== '' && numbersKey !== candidate.numbers
      const nameScore = titleScore(titleKey, candidate.title)
      return {
        project: candidate.project,
        score: Math.max(
          isSeries ? Math.min(nameScore, SERIES_SIMILARITY) : nameScore,
          identifierScore(idKey, candidate.identifier)
        )
      }
    })
    .filter(({ score }) => score >= 0.75)
    .sort((left, right) => right.score - left.score || left.project.identifier.localeCompare(right.project.identifier))
    .slice(0, MAX_MATCHES)
}
