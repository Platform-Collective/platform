//
// Copyright © 2026 Hardcore Engineering Inc.
// Copyright © 2026 Exaviz
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import type { Blob, Class, Doc, Hierarchy, Ref } from '@hcengineering/core'
import gifPlugin from './plugin'
import type {
  GifGridPage,
  GifPickerResult,
  GifSettings,
  ResolvedGifSettings,
  UploadValidation,
  WorkspaceGif
} from './types'

/** Uploads above this are rejected client-side. The repo enforces no upload limit at any
 * layer, and a GIF is served unresized, so every workspace member downloads whatever is
 * accepted here at full size.
 * @public */
export const MAX_GIF_BYTES = 8 * 1024 * 1024

/** @public */
export const MAX_GIF_DIMENSION = 2000

/** Bounded so the grid never pulls an unbounded number of full-size animated originals.
 * @public */
export const GIF_PAGE_SIZE = 24

/**
 * Derive searchable terms from the uploaded filename. Without this, keywords depend on a
 * human filling in a form at upload time, nobody does, and the search box is decoration.
 * @public
 */
export function filenameToKeywords (filename: string): string[] {
  const stem = filename.replace(/\.[^./\\]*$/, '')
  return stem
    .split(/[\s._\-+()[\]{}]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0)
}

/**
 * Whether chat inputs on objects of this class offer GIFs. The nearest class in the hierarchy
 * that carries the ClassGifSettings mixin decides, and the default is yes.
 * @public
 */
export function isGifAllowedForClass (
  hierarchy: Pick<Hierarchy, 'classHierarchyMixin'>,
  _class: Ref<Class<Doc>>
): boolean {
  return hierarchy.classHierarchyMixin(_class, gifPlugin.mixin.ClassGifSettings)?.allowGifs ?? true
}

/** @public */
export function filenameToTitle (filename: string): string {
  const words = filenameToKeywords(filename)
  if (words.length === 0) return filename
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

/**
 * An empty query is not a filter: it returns everything, so the grid shows the library rather
 * than a blank box until you type.
 * @public
 */
export function matchesQuery (gif: Pick<WorkspaceGif, 'title' | 'keywords'>, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return true
  if (gif.title.toLowerCase().includes(q)) return true
  return gif.keywords.some((k) => k.toLowerCase().includes(q))
}

/** @public */
export function validateUpload (
  file: { type: string, size: number },
  dimensions?: { width: number, height: number }
): UploadValidation {
  if (file.type !== 'image/gif') return { ok: false, reason: 'bad-mime' }
  if (file.size > MAX_GIF_BYTES) return { ok: false, reason: 'too-large' }
  if (dimensions !== undefined && (dimensions.width > MAX_GIF_DIMENSION || dimensions.height > MAX_GIF_DIMENSION)) {
    return { ok: false, reason: 'bad-dimensions' }
  }
  return { ok: true }
}

/**
 * What a workspace gets when no settings row exists: the feature on, GIPHY GIFs behind a click.
 * @public
 */
export const DEFAULT_GIF_SETTINGS: ResolvedGifSettings = { enabled: true, autoLoadExternal: false }

/**
 * Fills the gaps in the stored row, so a missing row or a missing field both mean the default.
 * @public
 */
export function resolveGifSettings (
  row: Partial<Pick<GifSettings, 'enabled' | 'autoLoadExternal'>> | undefined
): ResolvedGifSettings {
  return {
    enabled: row?.enabled ?? DEFAULT_GIF_SETTINGS.enabled,
    autoLoadExternal: row?.autoLoadExternal ?? DEFAULT_GIF_SETTINGS.autoLoadExternal
  }
}

/** @public */
export function isGifResult (result: unknown): result is Extract<GifPickerResult, { kind: 'gif' }> {
  return typeof result === 'object' && result !== null && (result as { kind?: unknown }).kind === 'gif'
}

/** @public */
export interface PickerResultHandler {
  insertGif: (gif: Extract<GifPickerResult, { kind: 'gif' }>) => void
  insertEmoji: (text: string, image: Ref<Blob>) => void
  focus: () => void
}

/**
 * Applies what GifPickerPopup (or EmojiPopup) closed with. A gif must never reach insertEmoji,
 * which renders an emoji node. The popup framework reports a dismissal as null or undefined.
 * @public
 */
export function insertPickerResult (result: unknown, handler: PickerResultHandler): void {
  if (result === null || result === undefined) return
  if (isGifResult(result)) {
    handler.insertGif(result)
  } else {
    const emoji = result as { text: string, image: Ref<Blob> }
    handler.insertEmoji(emoji.text, emoji.image)
  }
  handler.focus()
}

/** @public */
export function isEmojiResult (result: unknown): result is Extract<GifPickerResult, { kind: 'emoji' }> {
  return typeof result === 'object' && result !== null && (result as { kind?: unknown }).kind === 'emoji'
}

/**
 * Page N of the filtered library. Takes the page index, so "load more" advances rather than
 * returning the first page forever.
 * @public
 */
export function gridPage (items: WorkspaceGif[], page: number, pageSize: number = GIF_PAGE_SIZE): GifGridPage {
  const start = Math.max(0, page) * pageSize
  return {
    items: items.slice(start, start + pageSize),
    hasMore: items.length > start + pageSize
  }
}

/** The first item of the FILTERED result, so Enter picks what the user is looking at rather
 * than the first item of the whole library.
 * @public */
export function selectFirst (items: WorkspaceGif[]): WorkspaceGif | undefined {
  return items.length > 0 ? items[0] : undefined
}

/**
 * The library query a search box text stands for: '' for the unfiltered library, otherwise the
 * $like pattern. Texts that differ only in spacing or separators ("party parrot", "party_parrot")
 * give the same key, and so the same query and the same results.
 * @public
 */
export function librarySearchKey (text: string): string {
  const term = text.trim()
  return term === '' ? '' : likeContains(term)
}

/**
 * What Enter in the library search box picks: the first result, but only when the results on
 * screen were loaded for the text in the box. Enter hands the new query over synchronously and
 * its results arrive later, so until then the grid still shows the previous search and picking
 * from it would insert a GIF the user never searched for. shownFor is the librarySearchKey the
 * results on screen were loaded for, undefined before the first results load.
 * @public
 */
export function searchEnterPick (
  items: WorkspaceGif[],
  typed: string,
  shownFor: string | undefined
): WorkspaceGif | undefined {
  if (shownFor === undefined || librarySearchKey(typed) !== shownFor) return undefined
  return selectFirst(items)
}

/**
 * Enter picks the first result only when it is typed in the search box. The grid cells and the
 * Upload button are buttons, and Enter on one of those has to keep activating that button.
 * @public
 */
export function isSearchEnter (e: { key: string, target: object | null }): boolean {
  return e.key === 'Enter' && (e.target as { tagName?: string } | null)?.tagName === 'INPUT'
}

/** @public */
export type LibraryViewState = 'loading' | 'empty' | 'no-results' | 'populated'

/**
 * 'empty' and 'no-results' are deliberately different. Showing "your library is empty, upload
 * one" after a search that simply found nothing tells the user their library was wiped.
 * @public
 */
export function libraryViewState (opts: {
  loaded: boolean
  query: string
  total: number
  matched: number
}): LibraryViewState {
  if (!opts.loaded) return 'loading'
  if (opts.total === 0) return 'empty'
  if (opts.matched === 0) return 'no-results'
  return 'populated'
}

/**
 * The row id is derived from the file's checksum, so the database primary key is the dedup
 * constraint. A find-then-create check leaves a gap in which two uploads of the same bytes both
 * pass; with a derived id the second create collides instead of adding a second row.
 * @public
 */
export function gifIdFor (sha256: string): Ref<WorkspaceGif> {
  return `gif-${sha256}` as Ref<WorkspaceGif>
}

/**
 * A substring pattern for a server-side $like. The user's term is data. "%" and the escape
 * character are dropped, and the separators that titles are built from (see filenameToTitle)
 * become one space, which is a literal on both sides. That also removes "_", a one-character
 * wildcard on the server (ILIKE) but a literal in the client's live-query matcher, so both read
 * the same pattern and "party_parrot" finds "Party Parrot".
 * @public
 */
export function likeContains (term: string): string {
  const words = term
    .replace(/[\\%]/g, '')
    .split(/[\s._\-+()[\]{}]+/)
    .filter((w) => w.length > 0)
  return `%${words.join(' ')}%`
}

/**
 * One window of the library as the server returned it. hasMore comes from the server's total for
 * the same query, not from what was loaded, so an entry older than the window stays reachable.
 * @public
 */
export function libraryPage (items: WorkspaceGif[], total: number): GifGridPage {
  return { items, hasMore: total > items.length }
}

/**
 * Removing a library entry takes the gif out of every member's picker, so it is limited to the
 * member who uploaded it and workspace admins. Same rule chat applies to messages.
 *
 * The server enforces the same rule (GifMiddleware in @hcengineering/server-gif calls this
 * function) for removals, updates and mixins, so a direct removeDoc or updateDoc on someone
 * else's WorkspaceGif is rejected as Forbidden. The settings table uses it only to disable the
 * button. Removal drops the catalog row and keeps the blob.
 * @public
 */
export function canRemoveGif (
  gif: Pick<WorkspaceGif, 'createdBy'>,
  mySocialIds: readonly string[],
  isAdmin: boolean
): boolean {
  if (isAdmin) return true
  return gif.createdBy !== undefined && mySocialIds.includes(gif.createdBy)
}
