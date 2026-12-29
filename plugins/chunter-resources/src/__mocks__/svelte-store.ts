// SPDX-License-Identifier: EPL-2.0

// Minimal synchronous CommonJS stand-in for `svelte/store` (which ships as ESM).
// Derived stores are recomputed from their inputs, so `get()` sees current values.

export type Subscriber<T> = (value: T) => void
export type Unsubscriber = () => void
export type Updater<T> = (value: T) => T

export interface Readable<T> {
  subscribe: (run: Subscriber<T>) => Unsubscriber
}

export interface Writable<T> extends Readable<T> {
  set: (value: T) => void
  update: (updater: Updater<T>) => void
}

export function get<T> (store: Readable<T>): T {
  let value: T | undefined
  store.subscribe((v) => {
    value = v
  })()
  return value as T
}

export function writable<T> (initialValue: T): Writable<T> {
  let value = initialValue
  const subscribers = new Set<Subscriber<T>>()
  const set = (newValue: T): void => {
    value = newValue
    subscribers.forEach((run) => {
      run(value)
    })
  }
  return {
    subscribe: (run) => {
      subscribers.add(run)
      run(value)
      return () => subscribers.delete(run)
    },
    set,
    update: (updater) => {
      set(updater(value))
    }
  }
}

export function readable<T> (initialValue: T): Readable<T> {
  return writable(initialValue)
}

export function derived<T> (stores: Readable<any> | Array<Readable<any>>, fn: (values: any) => T): Readable<T> {
  const inputs = Array.isArray(stores) ? stores : [stores]
  const subscribers = new Set<Subscriber<T>>()
  const compute = (): T => (Array.isArray(stores) ? fn(stores.map((s) => get(s))) : fn(get(stores)))
  let value: T
  let unsubscribers: Unsubscriber[] = []

  const update = (): void => {
    value = compute()
    subscribers.forEach((run) => {
      run(value)
    })
  }

  return {
    subscribe: (run) => {
      if (subscribers.size === 0) {
        value = compute()
        let ready = false
        unsubscribers = inputs.map((s) =>
          s.subscribe(() => {
            if (ready) update()
          })
        )
        ready = true
      }
      subscribers.add(run)
      run(value)
      return () => {
        subscribers.delete(run)
        if (subscribers.size === 0) {
          unsubscribers.forEach((unsubscribe) => {
            unsubscribe()
          })
          unsubscribers = []
        }
      }
    }
  }
}
