// SPDX-License-Identifier: EPL-2.0

interface ProjectIdentity {
  name: string
  identifier: string
}

export const HIGH_PROJECT_SIMILARITY = 0.9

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

export function findSimilarProjects<T extends ProjectIdentity> (
  projects: T[],
  title: string,
  identifier: string
): Array<{ project: T, score: number }> {
  const titleKey = projectTitleKey(title)
  const idKey = identifierKey(identifier)
  return projects
    .map((project) => ({
      project,
      score: Math.max(
        titleScore(titleKey, projectTitleKey(project.name)),
        identifierScore(idKey, identifierKey(project.identifier))
      )
    }))
    .filter(({ score }) => score >= 0.75)
    .sort((left, right) => right.score - left.score || left.project.identifier.localeCompare(right.project.identifier))
    .slice(0, MAX_MATCHES)
}
