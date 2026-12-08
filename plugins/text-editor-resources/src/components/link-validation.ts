// SPDX-License-Identifier: EPL-2.0

/** Parse an absolute URL using the URL constructor available to editor clients. */
export function parseAbsoluteUrl (value: string): URL | undefined {
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

/** Check whether a link can be saved, including an empty link used to remove it. */
export function canSaveLink (link: string): boolean {
  return link === '' || parseAbsoluteUrl(link) !== undefined
}
