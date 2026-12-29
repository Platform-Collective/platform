// SPDX-License-Identifier: EPL-2.0
import { generateId } from '@hcengineering/core'
import { get, type Readable } from 'svelte/store'
import { popupstore } from './popups'
import type { DeviceOptions } from './types'

/** Property of `history.state` that marks an entry standing in for an open popup. */
const POPUP = 'popup'
const TRAVERSAL_TIMEOUT = 500

/** A history entry standing in for an open popup. */
interface PopupEntry {
  id: string
  key: string
  /** Distance from the page entry, including already closed popups. */
  depth: number
}

interface PopupState {
  [POPUP]: PopupEntry
}

type Intent = 'leave' | 'close' | 'restore'

let win: Window | undefined
let device: Readable<DeviceOptions> | undefined
let users = 0
let active = false
let unsubscribe: Array<() => void> = []
let recheck: ReturnType<typeof setTimeout> | undefined
// Entries of open popups, bottom first.
let entries: PopupEntry[] = []
// Own entry at the current position, undefined on a page entry.
let current: PopupEntry | undefined
// `current` belongs to a popup that was closed.
let spent = false
let takeBack: ReturnType<typeof setTimeout> | undefined
// Traverse a popup entry or an older page.
let pendingBack = 0
// Return to a popup that refused to close.
let pendingForward = 0
let intent: Intent = 'leave'
// Address the application shows.
let pageHref = ''
// Popups are being closed by Back, their entries need no take-back.
let closing = false
// Navigation waits for the page entry when the popup entries cannot be reused.
const navigation: Array<() => void> = []
let navigating = false
let traversal: ReturnType<typeof setTimeout> | undefined
const popupClosers = new Map<string, () => boolean>()

function readEntry (state: unknown): PopupEntry | undefined {
  const entry = (state as Partial<PopupState> | null)?.[POPUP]
  return typeof entry?.id === 'string' &&
    typeof entry.key === 'string' &&
    Number.isSafeInteger(entry.depth) &&
    entry.depth > 0
    ? entry
    : undefined
}

export function registerPopupCloser (id: string, close: () => boolean): () => void {
  popupClosers.set(id, close)
  return () => {
    if (popupClosers.get(id) === close) popupClosers.delete(id)
  }
}

function closePopupFromHistory (id: string): boolean {
  const close = popupClosers.get(id)
  if (close !== undefined) return close()
  const popup = get(popupstore).find((popup) => popup.id === id)
  popup?.onClose?.(undefined)
  popup?.close()
  return true
}

function clearTraversal (): void {
  clearTimeout(traversal)
  traversal = undefined
}

function expectTraversal (): void {
  if (traversal !== undefined) return
  traversal = setTimeout(() => {
    traversal = undefined
    pendingBack = pendingForward = 0
    const target = win
    if (target === undefined) return
    if (navigation.length > 0) {
      finishNavigation()
      return
    }
    if (users === 0) {
      win = undefined
      return
    }
    const marker = readEntry(target.history.state)
    current = marker === undefined ? undefined : entries.find((entry) => entry.key === marker.key)
    if (current === undefined && marker !== undefined) target.history.replaceState(null, '')
    if (target.location.href !== pageHref) {
      // The matching popstate never arrived. Keep the address the router already shows.
      current = undefined
      target.history.pushState(null, '', pageHref)
    }
    materialize()
  }, TRAVERSAL_TIMEOUT)
}

function back (purpose: Intent, steps = 1): void {
  pendingBack++
  intent = purpose
  current = undefined
  expectTraversal()
  if (steps === 1) win?.history.back()
  else win?.history.go(-steps)
}

function forward (): void {
  pendingForward++
  expectTraversal()
  win?.history.forward()
}

/** Leaves the entry of a popup that was closed. */
function leave (): void {
  takeBack = undefined
  if (!spent || current === undefined) return
  spent = false
  back('leave')
}

function add (id: string): void {
  const entry: PopupEntry = { id, key: generateId(), depth: 0 }
  entries.push(entry)
  if (pendingBack > 0 || pendingForward > 0) {
    // The entry is created once the traversal has settled.
    return
  }
  current = entry
  if (spent) {
    // Reuse the entry of the popup that was just closed.
    spent = false
    clearTimeout(takeBack)
    takeBack = undefined
    writeEntry(entry, true)
  } else {
    writeEntry(entry)
  }
}

function drop (entry: PopupEntry): void {
  entries = entries.filter((e) => e !== entry)
  if (closing || navigating || entry !== current || pendingBack > 0 || pendingForward > 0) return
  // The entry is still the current one. It is left a moment later,
  // so that navigate() or a popup opened right away can reuse it.
  spent = true
  if (takeBack === undefined) takeBack = setTimeout(leave, 0)
}

function writeEntry (entry: PopupEntry, replace = false): void {
  if (win === undefined) return
  const depth = readEntry(win.history.state)?.depth ?? 0
  entry.depth = replace ? depth : depth + 1
  const state = { popup: entry } satisfies PopupState
  if (replace) win.history.replaceState(state, '')
  else win.history.pushState(state, '')
}

/** Creates the entries of open popups that are above the current position. */
function materialize (): void {
  const from = current === undefined ? 0 : entries.indexOf(current) + 1
  for (const entry of entries.slice(from)) {
    current = entry
    writeEntry(entry)
  }
}

/** Closes the popups of the entries from `from` on, asking the top one first. */
function closeAbove (from: number): boolean {
  closing = true
  try {
    return entries
      .slice(from)
      .reverse()
      .every((entry) => closePopupFromHistory(entry.id))
  } finally {
    closing = false
  }
}

/** Returns to a popup that refused to close. */
function restore (): void {
  if (entries.length > 0 && pendingForward === 0) forward()
}

/** Brings the entries in line with the open popups. */
function sync (): void {
  if (!active || navigating || navigation.length > 0) return
  const open = new Set(
    get(popupstore)
      .filter((popup) => popup.dock !== true)
      .map((popup) => popup.id)
  )
  for (const entry of entries) {
    if (!open.has(entry.id)) drop(entry)
  }
  for (const id of open) {
    if (!entries.some((entry) => entry.id === id)) add(id)
  }
}

function update (): void {
  clearTimeout(recheck)
  if (win === undefined || device === undefined) return
  const narrow = get(device).twoRows
  if (narrow === active) return
  active = narrow
  if (narrow) {
    sync()
    return
  }
  // The popups stay open, only their entries are taken back.
  for (const entry of entries) drop(entry)
}

function start (target: Window, store: Readable<DeviceOptions>): void {
  if (win !== target) {
    win = target
    pageHref = target.location.href
    const left = readEntry(target.history.state)
    if (left !== undefined) back('leave', left.depth)
  }
  device = store
  unsubscribe = [popupstore.subscribe(sync), store.subscribe(track)]
}

function stop (): void {
  for (const off of unsubscribe) off()
  unsubscribe = []
  clearTimeout(takeBack)
  clearTimeout(recheck)
  takeBack = undefined
  recheck = undefined
  if (pendingBack === 0 && pendingForward === 0) win = undefined
  device = undefined
  active = false
  entries = []
  current = undefined
  spent = false
  closing = false
}

function track (): void {
  update()
  // Root.svelte changes `twoRows` in place after the store has notified.
  recheck = setTimeout(update, 0)
}

/**
 * Lets the browser Back button close popups while the screen is narrow.
 * Call it once for every popup list that is shown.
 * @returns a function that ends the observation.
 */
export function observePopupHistory (
  target: Window,
  store: Readable<DeviceOptions>,
  desktopPlatform: boolean
): () => void {
  if (desktopPlatform) return () => {}
  if (users++ === 0) start(target, store)
  return () => {
    if (--users === 0) stop()
  }
}

function finishNavigation (): void {
  clearTraversal()
  current = undefined
  entries = []
  navigating = true
  try {
    for (const write of navigation.splice(0)) write()
  } finally {
    navigating = false
    if (win !== undefined) pageHref = win.location.href
    sync()
    if (users === 0) win = undefined
  }
}

/** Writes navigation to a page entry, promoting a single popup entry for a push when possible. */
export function navigatePopupHistory (replace: boolean, write: (replaceEntry: boolean) => void): void {
  if (win === undefined) {
    write(replace)
    return
  }

  const depth = readEntry(win.history.state)?.depth ?? 0
  const waiting = pendingBack > 0 || pendingForward > 0
  const reuse = !waiting && !replace && depth === 1
  navigation.push(() => {
    write(replace || reuse)
  })
  clearTimeout(takeBack)
  takeBack = undefined
  spent = false
  if (waiting) return
  if (depth > 0 && !reuse) back('leave', depth)
  else finishNavigation()
}

/**
 * Called for every `popstate` event of the browser before the application reacts to it.
 * @returns true when the event belongs to a popup entry and is no navigation.
 */
export function handlePopupPopstate (): boolean {
  const target = win
  if (target === undefined) return false
  const url = target.location.href
  const marker = readEntry(target.history.state)
  if (!active && marker === undefined && current === undefined && pendingBack === 0 && pendingForward === 0) {
    pageHref = url
    return false
  }
  current = (marker !== undefined ? entries.find((entry) => entry.key === marker.key) : undefined) ?? marker
  let backward = false
  let forwardPending = false
  if (pendingBack > 0) {
    pendingBack--
    backward = true
  } else if (pendingForward > 0) {
    pendingForward--
    forwardPending = true
  }
  if (navigation.length > 0) {
    if (pendingBack === 0 && pendingForward === 0) {
      if (marker === undefined) finishNavigation()
      else back('leave', marker.depth)
    }
    return true
  }
  // Nothing changes for the application while the address is the one it shows.
  let keep = url === pageHref
  if (current !== undefined && current === entries[entries.length - 1]) {
    // Standing on the entry of the top popup, where the history belongs.
    materialize()
  } else if (forwardPending) {
    // On the way to a popup that refused to close.
    if (entries.length === 0) {
      if (current !== undefined) back('leave')
    } else {
      keep = true
      forward()
    }
  } else if (current !== undefined && !entries.includes(current)) {
    // An entry that belongs to no open popup: pass it.
    back(backward ? intent : 'close')
    keep = true
  } else if (backward && intent === 'leave' && entries.length > 0) {
    // A popup was opened while an entry was being taken back.
    materialize()
  } else if (entries.length > 0) {
    // Back was pressed: close the popups above the entry that was reached.
    if (!closeAbove(current === undefined ? 0 : entries.indexOf(current) + 1)) {
      keep = true
      restore()
    }
  }
  if (pendingBack === 0 && pendingForward === 0) {
    clearTraversal()
    if (users === 0) win = undefined
  }
  if (!keep) pageHref = url
  return keep
}
