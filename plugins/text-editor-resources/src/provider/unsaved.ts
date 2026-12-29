// SPDX-License-Identifier: EPL-2.0

import { type Readable, readonly, writable } from 'svelte/store'

/** Short connection losses are common, for example after a tab was asleep, so they stay without a notice. */
const NOTICE_DELAY_MS = 5000

/** Tracks whether the server has confirmed all local changes of a document. */
export class UnsavedChanges {
  private readonly pendingStore = writable(false)
  private readonly delayedStore = writable(false)
  private timer?: ReturnType<typeof setTimeout>

  isPending = false
  /** Some local changes are not confirmed yet. */
  readonly pending: Readable<boolean> = readonly(this.pendingStore)
  /** Changes are pending and the server has not confirmed anything for a while. */
  readonly delayed: Readable<boolean> = readonly(this.delayedStore)

  add (): void {
    if (this.isPending) return
    this.isPending = true
    this.pendingStore.set(true)
    this.startTimer()
  }

  /** The server confirmed a part, so the connection works even if the user keeps typing. */
  progress (): void {
    if (this.isPending) this.startTimer()
  }

  clear (): void {
    clearTimeout(this.timer)
    this.isPending = false
    this.pendingStore.set(false)
    this.delayedStore.set(false)
  }

  private startTimer (): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.delayedStore.set(true)
    }, NOTICE_DELAY_MS)
  }
}

let unsavedDocuments = 0

function askBeforeUnload (event: BeforeUnloadEvent): void {
  event.preventDefault()
  // Older browsers only ask if this is set.
  event.returnValue = ''
}

/** Lets the browser ask before the page is left while the document has unsaved changes. */
export function warnBeforeUnload (unsaved: Readable<boolean>): () => void {
  let counted = false
  const unsubscribe = unsaved.subscribe((value) => {
    if (value === counted) return
    counted = value
    unsavedDocuments += value ? 1 : -1
    // The listener exists only while it is needed, because it can keep a page out of the back/forward cache.
    if (unsavedDocuments > 0) window.addEventListener('beforeunload', askBeforeUnload)
    else window.removeEventListener('beforeunload', askBeforeUnload)
  })
  return () => {
    unsubscribe()
    if (!counted) return
    counted = false
    unsavedDocuments--
    if (unsavedDocuments === 0) window.removeEventListener('beforeunload', askBeforeUnload)
  }
}
