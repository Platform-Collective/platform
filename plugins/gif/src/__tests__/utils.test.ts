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

import gifPlugin from '../plugin'
import {
  DEFAULT_GIF_SETTINGS,
  isGifAllowedForClass,
  resolveGifSettings,
  GIF_PAGE_SIZE,
  canRemoveGif,
  gifIdFor,
  libraryPage,
  likeContains,
  MAX_GIF_BYTES,
  MAX_GIF_DIMENSION,
  filenameToKeywords,
  filenameToTitle,
  gridPage,
  isEmojiResult,
  insertPickerResult,
  isGifResult,
  isSearchEnter,
  libraryViewState,
  librarySearchKey,
  matchesQuery,
  searchEnterPick,
  selectFirst,
  validateUpload
} from '../utils'
import type { PersonId } from '@hcengineering/core'
import type { WorkspaceGif } from '../types'

const gif = (title: string, keywords: string[] = []): WorkspaceGif => ({ title, keywords }) as unknown as WorkspaceGif

const many = (n: number): WorkspaceGif[] => Array.from({ length: n }, (_, i) => gif(`g${i}`))

describe('filenameToKeywords', () => {
  // T-01
  it('splits a filename into lowercase terms and drops the extension', () => {
    expect(filenameToKeywords('party-parrot-dance.gif')).toEqual(['party', 'parrot', 'dance'])
    expect(filenameToKeywords('Shrug_Cat.GIF')).toEqual(['shrug', 'cat'])
  })

  // T-02: an unguarded split yields empty-string keywords, which then match every query.
  it('handles pathological names without producing empty terms', () => {
    for (const name of ['.gif', '', '---.gif', 'a...b.gif', '  spaced  name .gif', 'noext']) {
      expect(filenameToKeywords(name).every((k) => k.length > 0)).toBe(true)
    }
    expect(filenameToKeywords('---.gif')).toEqual([])
    expect(filenameToKeywords('noext')).toEqual(['noext'])
    expect(filenameToKeywords('ünïcode-café.gif')).toEqual(['ünïcode', 'café'])
    expect(filenameToKeywords('x'.repeat(200) + '.gif')).toEqual(['x'.repeat(200)])
  })

  it('falls back to the raw filename for a title it cannot derive', () => {
    expect(filenameToTitle('---.gif')).toBe('---.gif')
    expect(filenameToTitle('party-parrot.gif')).toBe('Party Parrot')
  })
})

describe('matchesQuery', () => {
  // T-03
  it('matches on the title, case-insensitively', () => {
    expect(matchesQuery(gif('Party Parrot'), 'parrot')).toBe(true)
    expect(matchesQuery(gif('Party Parrot'), 'PARTY')).toBe(true)
  })

  // T-04: a predicate ignoring keywords passes a title-only test.
  it('matches on a keyword that is absent from the title', () => {
    expect(matchesQuery(gif('IMG 4821', ['celebrate', 'confetti']), 'confetti')).toBe(true)
  })

  // T-05
  it('returns everything for an empty or whitespace query', () => {
    expect(matchesQuery(gif('anything'), '')).toBe(true)
    expect(matchesQuery(gif('anything'), '   ')).toBe(true)
  })

  // T-06: without this the whole describe passes against `() => true`.
  it('excludes an item that matches neither title nor keywords', () => {
    expect(matchesQuery(gif('Party Parrot', ['celebrate']), 'dinosaur')).toBe(false)
  })
})

describe('validateUpload', () => {
  const ok = { type: 'image/gif', size: 1024 }

  // T-13 first: if the validator rejected everything the rejection tests would still pass.
  it('accepts a valid gif', () => {
    expect(validateUpload(ok)).toEqual({ ok: true })
    expect(validateUpload({ type: 'image/gif', size: MAX_GIF_BYTES })).toEqual({ ok: true })
  })

  // T-10: asserts the reason, never the message. A copy edit must not turn this red.
  it('rejects a file over the size cap, at the boundary', () => {
    expect(validateUpload({ type: 'image/gif', size: MAX_GIF_BYTES + 1 })).toEqual({
      ok: false,
      reason: 'too-large'
    })
  })

  // T-11
  it('rejects every non-gif mime', () => {
    for (const type of ['image/png', 'image/jpeg', 'text/html', '', 'image/gif; charset=binary']) {
      expect(validateUpload({ type, size: 1024 })).toEqual({ ok: false, reason: 'bad-mime' })
    }
  })

  // T-12
  it('rejects oversized dimensions', () => {
    expect(validateUpload(ok, { width: MAX_GIF_DIMENSION + 1, height: 10 })).toEqual({
      ok: false,
      reason: 'bad-dimensions'
    })
    expect(validateUpload(ok, { width: MAX_GIF_DIMENSION, height: MAX_GIF_DIMENSION })).toEqual({ ok: true })
  })
})

describe('result discrimination', () => {
  const gifResult = { kind: 'gif' as const, 'file-id': 'blob-1' as never }
  const emojiResult = { kind: 'emoji' as const, text: '🎉' }

  // T-07
  it('isGifResult accepts a gif and rejects an emoji', () => {
    expect(isGifResult(gifResult)).toBe(true)
    expect(isGifResult(emojiResult)).toBe(false)
  })

  // T-08: the mirror direction. `(x) => x != null` passes T-07 and the positive case here.
  it('isEmojiResult accepts an emoji and rejects a gif', () => {
    expect(isEmojiResult(emojiResult)).toBe(true)
    expect(isEmojiResult(gifResult)).toBe(false)
  })

  // T-09: popup dismissal shapes. Both guards must reject, or the shell inserts on Escape.
  it('both guards reject dismissal shapes', () => {
    for (const v of [undefined, null, '', 0, {}, { kind: 'other' }, new Event('close')]) {
      expect(isGifResult(v)).toBe(false)
      expect(isEmojiResult(v)).toBe(false)
    }
  })
})

describe('gridPage', () => {
  // T-16: page index must be honoured, or "load more" is inert and page 0 shows forever.
  it('returns the correct disjoint window for each page', () => {
    const items = many(GIF_PAGE_SIZE * 2 + 5)
    const p0 = gridPage(items, 0)
    const p1 = gridPage(items, 1)
    expect(p0.items).toHaveLength(GIF_PAGE_SIZE)
    expect(p1.items).toHaveLength(GIF_PAGE_SIZE)
    expect(p0.items[0].title).not.toEqual(p1.items[0].title)
    expect(p0.items.map((i) => i.title)).not.toEqual(expect.arrayContaining(p1.items.map((i) => i.title)))
  })

  it('reports hasMore correctly at the boundaries', () => {
    expect(gridPage(many(GIF_PAGE_SIZE - 1), 0).hasMore).toBe(false)
    expect(gridPage(many(GIF_PAGE_SIZE), 0).hasMore).toBe(false)
    expect(gridPage(many(GIF_PAGE_SIZE + 1), 0).hasMore).toBe(true)
    expect(gridPage(many(GIF_PAGE_SIZE + 1), 1).hasMore).toBe(false)
  })

  it('handles an empty library and an out-of-range page', () => {
    expect(gridPage([], 0)).toEqual({ items: [], hasMore: false })
    expect(gridPage(many(5), 99).items).toEqual([])
  })
})

describe('selectFirst', () => {
  // T-19: the caller passes the FILTERED list; picking from the unfiltered library looks
  // correct until you actually search.
  it('returns the first item of what it is given', () => {
    expect(selectFirst([gif('a'), gif('b')])?.title).toBe('a')
  })

  // T-20: Enter on a no-results search must be a no-op, not an insert of undefined.
  it('returns undefined for an empty result set', () => {
    expect(selectFirst([])).toBeUndefined()
  })
})

describe('libraryViewState', () => {
  // T-18: loading must not read as empty, or every open flashes the upload CTA.
  it('distinguishes loading from empty', () => {
    expect(libraryViewState({ loaded: false, query: '', total: 0, matched: 0 })).toBe('loading')
    expect(libraryViewState({ loaded: true, query: '', total: 0, matched: 0 })).toBe('empty')
  })

  // A search that found nothing is NOT an empty library. Conflating them tells the user
  // their library was wiped.
  it('distinguishes a fruitless search from an empty library', () => {
    expect(libraryViewState({ loaded: true, query: 'parrot', total: 12, matched: 0 })).toBe('no-results')
  })

  it('reports populated when there are matches', () => {
    expect(libraryViewState({ loaded: true, query: '', total: 12, matched: 12 })).toBe('populated')
  })
})

describe('gifIdFor', () => {
  // T-60: the id is the dedup key. Two uploads of the same bytes must target the same row, so
  // the database primary key rejects the second one instead of a find-then-create gap.
  it('is deterministic per checksum and differs between checksums', () => {
    expect(gifIdFor('ab12')).toBe(gifIdFor('ab12'))
    expect(gifIdFor('ab12')).not.toBe(gifIdFor('ab13'))
  })
})

describe('likeContains', () => {
  // T-61: the query goes into a LIKE. Typed raw, "100%" or "_" would match everything, and the
  // server and the live-query matcher disagree about "_" and the escape character.
  it('wraps the term', () => {
    expect(likeContains('parrot')).toBe('%parrot%')
    expect(likeContains('  parrot ')).toBe('%parrot%')
  })

  it('drops the wildcard and escape characters', () => {
    expect(likeContains('100%')).toBe('%100%')
    expect(likeContains('a\\b')).toBe('%ab%')
  })

  it('turns title separators into a single space, so an underscore is never a wildcard', () => {
    expect(likeContains('party_parrot')).toBe('%party parrot%')
    expect(likeContains('party-parrot')).toBe('%party parrot%')
    expect(likeContains('_')).toBe('%%')
  })
})

describe('libraryPage', () => {
  // T-62: hasMore comes from the server total, not from the window we loaded, so older
  // uploads past the window are reachable.
  it('has more while the server reports more matches than are loaded', () => {
    expect(libraryPage(many(24), 60)).toEqual({ items: many(24), hasMore: true })
    expect(libraryPage(many(24), 24).hasMore).toBe(false)
    expect(libraryPage([], 0).hasMore).toBe(false)
  })
})

describe('canRemoveGif', () => {
  const author = (id: string | undefined): { createdBy: PersonId | undefined } => ({
    createdBy: id as PersonId | undefined
  })
  const mine = author('me-1')
  // T-63: removing a catalog row takes the gif out of everyone's picker, so it is limited to
  // the uploader and workspace admins, the same rule chunter applies to messages.
  it('lets the uploader remove their own gif', () => {
    expect(canRemoveGif(mine, ['me-1', 'me-2'], false)).toBe(true)
  })

  it('refuses a regular member removing someone else’s gif', () => {
    expect(canRemoveGif(author('other'), ['me-1'], false)).toBe(false)
  })

  it('lets an admin remove anyone’s gif', () => {
    expect(canRemoveGif(author('other'), ['me-1'], true)).toBe(true)
  })

  it('refuses when the author is unknown and the caller is not an admin', () => {
    expect(canRemoveGif(author(undefined), ['me-1'], false)).toBe(false)
  })
})

describe('isSearchEnter', () => {
  // The library tab's Enter-to-pick must fire only from the search box. A focused grid cell or
  // the Upload button also sits under the same container, and Enter there means "activate me".
  it('accepts Enter typed in a text input', () => {
    expect(isSearchEnter({ key: 'Enter', target: { tagName: 'INPUT' } })).toBe(true)
  })

  it('refuses Enter on a button, so a focused cell keeps its own click', () => {
    expect(isSearchEnter({ key: 'Enter', target: { tagName: 'BUTTON' } })).toBe(false)
  })

  it('refuses other keys in the input', () => {
    expect(isSearchEnter({ key: 'a', target: { tagName: 'INPUT' } })).toBe(false)
  })

  it('refuses an event with no target', () => {
    expect(isSearchEnter({ key: 'Enter', target: null })).toBe(false)
  })
})

describe('librarySearchKey', () => {
  it('is empty for an empty or blank box, which queries the whole library', () => {
    expect(librarySearchKey('')).toBe('')
    expect(librarySearchKey('   ')).toBe('')
  })

  it('is the $like pattern otherwise', () => {
    expect(librarySearchKey(' dog ')).toBe(likeContains('dog'))
  })

  it('is the same for texts that differ only in separators, since they run the same query', () => {
    expect(librarySearchKey('party_parrot')).toBe(librarySearchKey('party  parrot'))
  })

  it('tells a text of separators only apart from an empty box, since they run different queries', () => {
    expect(librarySearchKey('...')).not.toBe(librarySearchKey(''))
  })
})

describe('searchEnterPick', () => {
  // Enter in the search box dispatches the new query synchronously, but its results arrive
  // later. Until they do, the grid still shows the previous search, so Enter must not pick
  // from it. shownFor is the key of the search the results on screen were loaded for.
  const dogs = [gif('dog 1'), gif('dog 2')]
  const dog = librarySearchKey('dog')

  it('picks the first result when the results on screen are for what is typed', () => {
    expect(searchEnterPick(dogs, 'dog', dog)?.title).toBe('dog 1')
  })

  it('picks nothing while the results on screen are still for the previous search', () => {
    expect(searchEnterPick(dogs, 'cat', dog)).toBeUndefined()
  })

  it('picks nothing before the first results have loaded', () => {
    expect(searchEnterPick([], '', undefined)).toBeUndefined()
    expect(searchEnterPick(dogs, 'dog', undefined)).toBeUndefined()
  })

  it('picks when the typed text runs the same query as the one on screen', () => {
    expect(searchEnterPick(dogs, '  dog ', dog)?.title).toBe('dog 1')
    const parrots = [gif('party parrot')]
    expect(searchEnterPick(parrots, 'party_parrot', librarySearchKey('party parrot'))?.title).toBe('party parrot')
  })

  it('picks from the unfiltered view when the box is empty, but not for a text of separators', () => {
    expect(searchEnterPick(dogs, '', '')?.title).toBe('dog 1')
    expect(searchEnterPick(dogs, '...', '')).toBeUndefined()
  })

  it('picks nothing when the current search has no results', () => {
    expect(searchEnterPick([], 'cat', librarySearchKey('cat'))).toBeUndefined()
  })
})

describe('insertPickerResult', () => {
  const handler = (): { insertGif: jest.Mock, insertEmoji: jest.Mock, focus: jest.Mock } => ({
    insertGif: jest.fn(),
    insertEmoji: jest.fn(),
    focus: jest.fn()
  })

  // T-52: a gif must never travel down the emoji path. insertEmoji routes to the emoji node,
  // which renders at 1.3em, is an atom, drops its blob in the markdown serializer and has no
  // html serializer case at all.
  it('routes a gif result to insertGif and never to insertEmoji', () => {
    const h = handler()
    insertPickerResult({ kind: 'gif', 'file-id': 'blob-1', width: 320, height: 240 }, h)
    expect(h.insertGif).toHaveBeenCalledTimes(1)
    expect(h.insertEmoji).not.toHaveBeenCalled()
    expect(h.focus).toHaveBeenCalled()
  })

  // T-53 and T-54: the image argument is what makes a custom emoji render as an image instead
  // of literal :shortcode: text.
  it('routes an emoji result to insertEmoji and forwards the image', () => {
    const h = handler()
    insertPickerResult({ kind: 'emoji', text: ':party:', image: 'blob-9' }, h)
    expect(h.insertEmoji).toHaveBeenCalledWith(':party:', 'blob-9')
    expect(h.insertGif).not.toHaveBeenCalled()
    expect(h.focus).toHaveBeenCalled()
  })

  // T-55: the popup framework calls back with undefined on dismiss. Losing this guard means an
  // insert on every Escape and every click-outside.
  it('inserts nothing when the picker is dismissed', () => {
    for (const dismissal of [undefined, null]) {
      const h = handler()
      insertPickerResult(dismissal, h)
      expect(h.insertEmoji).not.toHaveBeenCalled()
      expect(h.insertGif).not.toHaveBeenCalled()
      expect(h.focus).not.toHaveBeenCalled()
    }
  })
})

describe('resolveGifSettings', () => {
  // An existing workspace has no row. It must behave exactly as before this setting existed:
  // GIFs on, GIPHY GIFs behind a click.
  it('uses the defaults when no row exists', () => {
    expect(resolveGifSettings(undefined)).toEqual({ enabled: true, autoLoadExternal: false })
    expect(DEFAULT_GIF_SETTINGS).toEqual({ enabled: true, autoLoadExternal: false })
  })

  it('fills a missing field from the default', () => {
    expect(resolveGifSettings({ enabled: false })).toEqual({ enabled: false, autoLoadExternal: false })
    expect(resolveGifSettings({ autoLoadExternal: true })).toEqual({ enabled: true, autoLoadExternal: true })
  })

  it('keeps stored values', () => {
    expect(resolveGifSettings({ enabled: false, autoLoadExternal: true })).toEqual({
      enabled: false,
      autoLoadExternal: true
    })
  })
})

describe('isGifAllowedForClass', () => {
  // A stand-in for Hierarchy.classHierarchyMixin: the nearest class up the parent chain that has the mixin.
  const parents: Record<string, string | undefined> = { child: 'parent', parent: undefined, other: undefined }
  const hierarchy = (settings: Record<string, boolean>): any => ({
    classHierarchyMixin: (_class: string, mixin: string) => {
      expect(mixin).toBe(gifPlugin.mixin.ClassGifSettings)
      for (let c: string | undefined = _class; c !== undefined; c = parents[c]) {
        if (c in settings) return { allowGifs: settings[c] }
      }
      return undefined
    }
  })

  it('allows GIFs for a class without the mixin', () => {
    expect(isGifAllowedForClass(hierarchy({}), 'other' as any)).toBe(true)
  })

  it('follows the mixin on the class and on a parent class', () => {
    expect(isGifAllowedForClass(hierarchy({ parent: false }), 'parent' as any)).toBe(false)
    expect(isGifAllowedForClass(hierarchy({ parent: false }), 'child' as any)).toBe(false)
    expect(isGifAllowedForClass(hierarchy({ parent: false }), 'other' as any)).toBe(true)
  })

  it('lets a subclass switch GIFs back on', () => {
    expect(isGifAllowedForClass(hierarchy({ parent: false, child: true }), 'child' as any)).toBe(true)
  })
})
