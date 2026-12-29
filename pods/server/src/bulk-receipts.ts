// SPDX-License-Identifier: EPL-2.0

export interface ReceiptLimits {
  // Receipts of all accounts, counting the places that running requests hold.
  total: number
  // Completed receipts, and also running requests, of one account.
  perAccount: number
  retentionMs: number
}

interface CompletedReceipt<T> {
  hash: string
  results: T
  expires: number
}

interface RunningRequest {
  hash: string
  // The request has no place of its own. Its receipt replaces a completed one of the same account.
  replaces: boolean
}

interface AccountReceipts<T> {
  // The oldest receipt comes first.
  completed: Map<string, CompletedReceipt<T>>
  running: Map<string, RunningRequest>
}

export type ReceiptLookup<T> =
  | { state: 'none' }
  | { state: 'running', hash: string }
  | { state: 'completed', hash: string, results: T }

/**
 * Receipts of bulk writes, by account and key.
 *
 * A running request holds a place for its receipt from the start: a free one, or the place of one completed
 * receipt of the same account that no other running request counts on. This keeps the total within its limit,
 * and a completed request drops at most one receipt, which always belongs to its own account.
 */
export class BulkReceipts<T> {
  private readonly accounts = new Map<string, AccountReceipts<T>>()

  constructor (private readonly limits: ReceiptLimits) {}

  find (account: string, key: string, now: number): ReceiptLookup<T> {
    const entry = this.accounts.get(account)
    const running = entry?.running.get(key)
    if (running !== undefined) return { state: 'running', hash: running.hash }
    const completed = entry?.completed.get(key)
    if (completed === undefined || completed.expires <= now) return { state: 'none' }
    return { state: 'completed', hash: completed.hash, results: completed.results }
  }

  /** Registers a running request. Returns the time in ms to wait when there is no place for its receipt. */
  start (account: string, key: string, hash: string, now: number): number | undefined {
    this.dropExpired(now)
    const entry = this.accounts.get(account) ?? { completed: new Map(), running: new Map() }
    if (entry.running.size >= this.limits.perAccount) return 1000
    const replaces = this.heldPlaces() >= this.limits.total
    if (replaces && entry.completed.size <= this.replacing(entry)) return this.nextExpiry(now)
    entry.running.set(key, { hash, replaces })
    this.accounts.set(account, entry)
    return undefined
  }

  /** Ends a running request. Without results it leaves no receipt and drops none. */
  finish (account: string, key: string, now: number, results?: T): void {
    const entry = this.accounts.get(account)
    const request = entry?.running.get(key)
    if (entry === undefined || request === undefined) return
    this.dropExpired(now)
    entry.running.delete(key)
    if (results !== undefined) {
      if (entry.completed.size >= this.limits.perAccount || this.heldPlaces() >= this.limits.total) {
        const [oldest] = entry.completed.keys()
        entry.completed.delete(oldest)
      }
      entry.completed.set(key, { hash: request.hash, results, expires: now + this.limits.retentionMs })
    }
    if (entry.running.size === 0 && entry.completed.size === 0) this.accounts.delete(account)
  }

  private replacing (entry: AccountReceipts<T>): number {
    return [...entry.running.values()].filter(({ replaces }) => replaces).length
  }

  private heldPlaces (): number {
    let places = 0
    for (const entry of this.accounts.values()) {
      const replacing = this.replacing(entry)
      // A request keeps the place it counts on, even when the receipt there expires in the meantime.
      places += entry.running.size - replacing + Math.max(entry.completed.size, replacing)
    }
    return places
  }

  private dropExpired (now: number): void {
    for (const [account, entry] of this.accounts) {
      for (const [key, { expires }] of entry.completed) {
        if (expires <= now) entry.completed.delete(key)
      }
      if (entry.running.size === 0 && entry.completed.size === 0) this.accounts.delete(account)
    }
  }

  private nextExpiry (now: number): number {
    let earliest = Number.POSITIVE_INFINITY
    for (const { completed } of this.accounts.values()) {
      for (const { expires } of completed.values()) earliest = Math.min(earliest, expires)
    }
    return Number.isFinite(earliest) ? earliest - now : 1000
  }
}
