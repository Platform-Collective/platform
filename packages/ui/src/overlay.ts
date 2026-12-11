// SPDX-License-Identifier: EPL-2.0
import { Analytics } from '@hcengineering/analytics'
import { tick } from 'svelte'
import { get, readonly, writable } from 'svelte/store'
import type { Readable } from 'svelte/store'

export type OverlayKind = 'navigator' | 'component-navigator' | 'widget' | 'properties' | 'create' | 'more'

interface Entry {
  key: string
  position: number
  state: Record<string, unknown>
  url: string
}

interface HistoryMarker {
  id: string
  session: string
  level: number
  base: number
  successor?: number
}

interface ChildPopup {
  id: string
  close: () => boolean
  triggers: Array<HTMLElement | null>
}

interface Overlay {
  id: string
  kind: OverlayKind
  triggers: Array<HTMLElement | null>
  canClose?: () => Promise<boolean>
  entries: Entry[]
  closing: boolean
  ancestors: ChildPopup[]
}

interface Transition {
  main: boolean
  run: () => void | Promise<void>
  done?: () => void
}

const HISTORY_KEY = 'hulyOverlay'
const ENTRY_KEY = 'hulyEntry'
const session = identity()
const current = writable<OverlayKind | undefined>(undefined)
const source = writable<object | undefined>(undefined)
/** The single main overlay. Child popups retain their existing popup store. */
export const overlayStore: Readable<OverlayKind | undefined> = readonly(current)
/** The mounted instance that requested the main overlay, when supplied. */
export const overlaySourceStore: Readable<object | undefined> = readonly(source)
let overlay: Overlay | undefined
let children: ChildPopup[] = []
const jobs: Transition[] = []
let running = false
let checking = false
let publishing = false
let executingNavigation = false
let mainRequests = 0
let closeRequest: Promise<boolean> | undefined
let revision = 0
let traversal:
  | { target: Pick<Entry, 'position'> & Partial<Pick<Entry, 'key'>>, resolve: (matched: boolean) => void }
  | undefined
let reconcilePopups: () => void = () => {}
const popupRegistry = new Map<string, ChildPopup>()
const retired = new Set<string>()
let recentTriggers: Array<HTMLElement | null> = []
const pushState = history.pushState.bind(history)
const replaceState = history.replaceState.bind(history)
let entry = readEntry(history.state)
let furthest = entry.position

function identity (): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function record (state: unknown): Record<string, unknown> {
  return state !== null && typeof state === 'object' ? (state as Record<string, unknown>) : {}
}

function marker (state: unknown): HistoryMarker | undefined {
  const value = record(record(state)[HISTORY_KEY])
  if (typeof value.level !== 'number') return
  return value as unknown as HistoryMarker
}

function readEntry (state: unknown, position = 0): Entry {
  const data = record(state)
  const metadata = record(data[ENTRY_KEY])
  return {
    key: typeof metadata.key === 'string' ? metadata.key : identity(),
    position: typeof metadata.position === 'number' ? metadata.position : position,
    state: data,
    url: window.location.href
  }
}

function stamp (value: Entry): Record<string, unknown> {
  return { ...value.state, [ENTRY_KEY]: { key: value.key, position: value.position } }
}

// Observe application pushes as well as overlay pushes, including state-only routes.
history.pushState = (data, unused, url) => {
  entry = readEntry(data, entry.position + 1)
  entry.key = identity()
  entry.position = readEntry(history.state).position + 1
  pushState(stamp(entry), unused, url)
  entry = readEntry(history.state)
  furthest = entry.position
}
history.replaceState = (data, unused, url) => {
  const previous = readEntry(history.state, entry.position)
  entry = { ...previous, state: record(data) }
  replaceState(stamp(entry), unused, url)
  entry = readEntry(history.state)
}
replaceState(stamp(entry), '')

function report (error: unknown): void {
  Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
}

function pump (): void {
  if (running) return
  const index = jobs.findIndex((job) => !checking || !job.main)
  if (index < 0) return
  const job = jobs.splice(index, 1)[0]
  running = true
  try {
    const result = job.run()
    if (result === undefined) {
      running = false
      job.done?.()
      pump()
      return
    }
    void Promise.resolve(result)
      .catch(report)
      .finally(() => {
        running = false
        job.done?.()
        pump()
      })
  } catch (error) {
    report(error)
    running = false
    pump()
  }
}

function transition (run: Transition['run'], main = false, done?: () => void): void {
  jobs.push({ main, run, done })
  pump()
}

async function move (target: Pick<Entry, 'position'> & Partial<Pick<Entry, 'key'>>): Promise<void> {
  while (entry.position !== target.position || (target.key !== undefined && entry.key !== target.key)) {
    const delta = target.position - entry.position
    if (delta === 0) throw new Error('History entry was replaced during traversal')
    await new Promise<boolean>((resolve) => {
      traversal = { target, resolve }
      history.go(delta)
    })
  }
}

function publish (): void {
  publishing = true
  try {
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  } finally {
    publishing = false
  }
}

function liveEntry (): Entry {
  return overlay?.entries.at(-1) ?? entry
}

function pushLevel (): void {
  const active = overlay
  if (active === undefined) return
  const depth = active.entries.length
  history.pushState(
    { ...history.state, [HISTORY_KEY]: { id: active.id, session, level: depth, base: active.entries[0].position } },
    ''
  )
  active.entries.push(entry)
}

async function focus (triggers: Array<HTMLElement | null>, expectedRevision = revision): Promise<void> {
  await tick()
  if (revision !== expectedRevision) return
  const element = triggers.find(
    (element) =>
      element?.isConnected === true &&
      element.matches('button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]') &&
      !element.matches(':disabled') &&
      element.closest('[inert], [hidden], [aria-hidden="true"]') === null
  )
  element?.focus({ preventScroll: true })
}

async function trim (keep: number): Promise<boolean> {
  const active = overlay
  if (active === undefined) return true
  let triggers: Array<HTMLElement | null> = []
  while (children.length > keep) {
    const child = children.at(-1) as ChildPopup
    let accepted = false
    try {
      accepted = child.close()
    } catch (error) {
      report(error)
    }
    if (!accepted) break
    children.pop()
    retired.add((active.entries.pop() as Entry).key)
    triggers = child.triggers
    revision++
  }
  recentTriggers = triggers
  const expectedRevision = revision
  await move(liveEntry())
  await focus(triggers, expectedRevision)
  return children.length === keep
}

async function finish (): Promise<void> {
  const active = overlay
  if (active === undefined) return
  active.entries.slice(1).forEach((value) => retired.add(value.key))
  overlay = undefined
  children = []
  revision++
  current.set(undefined)
  source.set(undefined)
  await focus(active.triggers)
}

/** Run one main intent; a pending guard yields the transition queue to its children. */
async function request (
  action: () => Promise<boolean>,
  guard = true,
  applicable: () => boolean = () => true
): Promise<boolean> {
  mainRequests++
  return await new Promise<boolean>((resolve, reject) => {
    let result = false
    const complete = async (accepted: boolean): Promise<void> => {
      checking = false
      try {
        result = accepted && (await action())
      } catch (error) {
        reject(error)
      } finally {
        mainRequests--
      }
    }
    transition(
      async () => {
        if (!applicable()) {
          await complete(false)
          return
        }
        if (!guard || overlay?.canClose === undefined) {
          await complete(true)
          return
        }
        checking = true
        try {
          const decision = overlay.canClose()
          void decision.then(
            (accepted) => {
              transition(
                async () => {
                  await complete(accepted)
                },
                false,
                () => {
                  resolve(result)
                }
              )
            },
            (error) => {
              transition(() => {
                checking = false
                mainRequests--
                reject(error)
              })
            }
          )
        } catch (error) {
          checking = false
          mainRequests--
          reject(error)
        }
      },
      true,
      () => {
        if (!checking) resolve(result)
      }
    )
  })
}

async function closeMain (destination?: Entry): Promise<boolean> {
  const active = overlay
  if (active === undefined) return true
  active.closing = true
  try {
    if (!(await trim(0))) {
      await move(liveEntry())
      return false
    }
    if (destination !== undefined && destination.position > liveEntry().position) {
      // Remember a forward exit on the retired main entry across reloads.
      history.replaceState(
        { ...history.state, [HISTORY_KEY]: { ...marker(history.state), successor: destination.position } },
        ''
      )
    }
    await move(destination ?? active.entries[0])
    await finish()
    return true
  } finally {
    active.closing = false
  }
}

async function visit (destination: Entry, direction: number): Promise<void> {
  const active = overlay
  const mark = marker(destination.state)
  if (
    mark !== undefined &&
    (active === undefined ||
      mark.session !== session ||
      mark.id !== active.id ||
      retired.has(destination.key) ||
      !active.entries.some((value) => value.key === destination.key))
  ) {
    const successor = mark.successor ?? (destination.position < furthest ? destination.position + 1 : undefined)
    if (direction > 0 && successor !== undefined) {
      await move({ position: successor })
      await visit(entry, direction)
      return
    }
    const target = active?.entries.at(-1) ?? { position: mark.base ?? destination.position - mark.level }
    await move(target)
    if (active === undefined) publish()
    return
  }
  if (active === undefined) {
    await move(destination)
    publish()
    return
  }
  // Restore the exact live entry before invoking any guard. A native hash push
  // lies ahead of it, whereas Back can cross several application entries.
  await move(liveEntry())
  if (mark?.id === active.id && mark.session === session) {
    await trim(mark.level - 1)
    await move(liveEntry())
    return
  }
  if (checking) return
  const returningToBase = destination.key === active.entries[0].key
  void request(async () => {
    if (!(await closeMain(destination))) return false
    if (!returningToBase) publish()
    return true
  }).catch(report)
}

function popstate (event: PopStateEvent): void {
  if (publishing) return
  const previous = entry
  const metadata = record(record(event.state)[ENTRY_KEY])
  // Native same-document navigation creates an unmarked entry after the current
  // one. Preserve the desktop route when the native event has no state of its own.
  const nativePush =
    metadata.key === undefined &&
    window.location.href.split('#')[0] === previous.url.split('#')[0] &&
    window.location.href !== previous.url
  entry = readEntry(
    event.state,
    nativePush ? previous.position + 1 : (traversal?.target.position ?? previous.position - 1)
  )
  if (metadata.key === undefined) {
    if (nativePush && previous.state.location !== undefined) {
      entry.state = { ...entry.state, location: previous.state.location }
    }
    replaceState(stamp(entry), '')
    entry = readEntry(history.state)
  }
  const destination = entry
  furthest = Math.max(furthest, destination.position)
  const direction = Math.sign(destination.position - previous.position)
  if (traversal !== undefined) {
    event.stopImmediatePropagation()
    const pending = traversal
    traversal = undefined
    const matched =
      destination.position === pending.target.position &&
      (pending.target.key === undefined || destination.key === pending.target.key)
    if (!matched) {
      transition(async () => {
        await visit(destination, direction)
      })
    }
    pending.resolve(matched)
    return
  }
  if (overlay === undefined && marker(event.state) === undefined) return
  event.stopImmediatePropagation()
  transition(async () => {
    await visit(destination, direction)
  })
}

window.addEventListener('popstate', popstate, true)
const orphan = marker(history.state)
if (orphan !== undefined) {
  transition(async () => {
    await move({ position: orphan.base ?? entry.position - orphan.level })
    publish()
  })
}

/** Open a UI overlay, replacing any other main overlay after its close guard accepts. */
export async function openOverlay (
  kind: OverlayKind,
  trigger: HTMLElement | null,
  canClose?: () => Promise<boolean>,
  owner?: object
): Promise<boolean> {
  return await request(async () => {
    if (overlay !== undefined) {
      overlay.closing = true
      if (!(await trim(0))) {
        overlay.closing = false
        return false
      }
      overlay = { ...overlay, kind, canClose, triggers: [trigger, ...overlay.triggers], closing: false }
    } else {
      const parent = trigger?.closest<HTMLElement>('[data-overlay-popup-id]')?.dataset.overlayPopupId
      const popups = [...popupRegistry.values()]
      const ancestors =
        parent === undefined ? [] : popups.slice(0, popups.findIndex((popup) => popup.id === parent) + 1)
      overlay = { id: identity(), kind, canClose, triggers: [trigger], closing: false, entries: [entry], ancestors }
      pushLevel()
    }
    source.set(owner)
    current.set(kind)
    reconcilePopups()
    return true
  })
}

/** Close an owner's complete overlay branch after the main and child guards accept. */
export async function closeOverlayBranch (owner: object): Promise<boolean> {
  return await request(
    async () => await closeMain(),
    true,
    () => overlay !== undefined && get(source) === owner
  )
}

/** Close the top child or main overlay; concurrent main closes share one decision. */
export async function closeOverlay (): Promise<boolean> {
  if (checking && children.length > 0) {
    return await new Promise<boolean>((resolve) => {
      transition(async () => {
        resolve(await trim(children.length - 1))
      })
    })
  }
  if (closeRequest !== undefined) return await closeRequest
  // Child closure needs no main guard. Select at execution time to include opens
  // submitted earlier in the same turn.
  closeRequest = request(async () => {
    if (overlay === undefined) return false
    if (children.length > 0) return await trim(children.length - 1)
    return await closeMain()
  }, children.length === 0)
  try {
    return await closeRequest
  } finally {
    closeRequest = undefined
  }
}

/** @internal Serialize navigation; current-route selections dismiss navigation menus. */
export function deferOverlayNavigation (navigate: () => void, sameLocation: () => boolean = () => false): boolean {
  if (executingNavigation || (overlay === undefined && mainRequests === 0 && jobs.length === 0 && !running)) {
    return false
  }
  void request(
    async () => {
      if (!(await closeMain())) return false
      executingNavigation = true
      try {
        navigate()
      } finally {
        executingNavigation = false
      }
      return true
    },
    true,
    () =>
      !sameLocation() ||
      overlay?.kind === 'navigator' ||
      overlay?.kind === 'component-navigator' ||
      overlay?.kind === 'more'
  ).catch(report)
  return true
}

/** @internal Identify the current owner of asynchronously loaded child content. */
export function getOverlayOwner (): object | undefined {
  return overlay
}

/** @internal Use the same popup ancestry for focus containment and history membership. */
export function isOverlayPopupChild (id: string): boolean {
  const popup = popupRegistry.get(id)
  return overlay !== undefined && (popup === undefined || !overlay.ancestors.includes(popup))
}

/** @internal Register visible popup reconciliation without a controller/store import cycle. */
export function setOverlayPopupReconciler (reconcile: () => void): void {
  reconcilePopups = reconcile
}

/** @internal Record popup lifetime and its focus ancestry, including ordinary popups. */
export function overlayPopupOpened (id: string, close: () => boolean, trigger: HTMLElement | null): boolean {
  if (overlay?.closing === true) return false
  popupRegistry.set(id, { id, close, triggers: [trigger, ...recentTriggers] })
  revision++
  return true
}

/** @internal Reconcile the displayed undocked stack through the transition queue. */
export function reconcileOverlayPopups (ids: string[]): void {
  transition((): void | Promise<void> => {
    const active = overlay
    if (active === undefined || active.closing) return
    const next = ids
      .filter(isOverlayPopupChild)
      .map((id) => popupRegistry.get(id))
      .filter((value): value is ChildPopup => value !== undefined)
    let common = 0
    while (common < children.length && common < next.length && children[common] === next[common]) common++
    while (children.length > common) {
      const removed = children.pop() as ChildPopup
      recentTriggers = removed.triggers
      retired.add((active.entries.pop() as Entry).key)
    }
    const append = (): void => {
      for (const child of next.slice(common)) {
        children.push(child)
        pushLevel()
      }
    }
    if (entry.key !== liveEntry().key) return move(liveEntry()).then(append)
    append()
  })
}

/** @internal Forget a popup after its guarded store mutation has completed. */
export function overlayPopupClosed (id: string): void {
  const child = popupRegistry.get(id)
  if (child !== undefined) recentTriggers = child.triggers
  popupRegistry.delete(id)
  revision++
  const expected = revision
  transition(async () => {
    await focus(child?.triggers ?? [], expected)
    if (revision === expected) recentTriggers = []
  })
}
