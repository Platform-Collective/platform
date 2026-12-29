// Copyright © 2026 Hardcore Engineering Inc.
// Licensed under the Eclipse Public License, Version 2.0

const owners = new Map<number, AbortController>()
const cancelledController = new AbortController()
cancelledController.abort()

function getSignal (index: number): AbortSignal {
  let owner = owners.get(index)
  if (owner === undefined) {
    owner = new AbortController()
    owners.set(index, owner)
  }
  return owner.signal
}

export function cancelFilterQuery (index: number): void {
  const owner = owners.get(index)
  owners.delete(index)
  owner?.abort()
}

// Capture every filter before the first lookup. Removal aborts that generation;
// reusing its numeric index creates a new signal and cannot revive old work.
export class FilterQueryLifetime {
  private readonly signals: AbortSignal[]
  // Pending waits share one abort listener. It is attached by the first wait and
  // released by the last one, so an idle lifetime holds no listener on the
  // long-lived owner signals.
  private pending = 0
  private aborted: Promise<undefined> | undefined
  private resolveAborted: () => void = () => {}

  private constructor (signals: AbortSignal[]) {
    this.signals = signals
  }

  static register (indexes: number[]): FilterQueryLifetime {
    return new FilterQueryLifetime(indexes.map(getSignal))
  }

  static capture (index: number): FilterQueryLifetime {
    return new FilterQueryLifetime([owners.get(index)?.signal ?? cancelledController.signal])
  }

  private readonly cancel = (): void => {
    this.release()
    this.resolveAborted()
  }

  private watch (): Promise<undefined> {
    if (this.aborted !== undefined) return this.aborted
    if (!this.isActive()) return Promise.resolve(undefined)
    this.aborted = new Promise<undefined>((resolve) => {
      this.resolveAborted = () => {
        resolve(undefined)
      }
    })
    for (const signal of this.signals) signal.addEventListener('abort', this.cancel, { once: true })
    return this.aborted
  }

  private release (): void {
    if (this.aborted === undefined) return
    this.aborted = undefined
    for (const signal of this.signals) signal.removeEventListener('abort', this.cancel)
  }

  isActive (): boolean {
    return this.signals.every((signal) => !signal.aborted)
  }

  async waitFor<T> (operation: Promise<T>): Promise<T | undefined> {
    const aborted = this.watch()
    this.pending++
    try {
      return await Promise.race([operation.then((value) => (this.isActive() ? value : undefined)), aborted])
    } finally {
      if (--this.pending === 0) this.release()
    }
  }
}
