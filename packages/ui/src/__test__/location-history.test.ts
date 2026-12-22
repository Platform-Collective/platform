//
// Copyright © 2026 TraceX SAS.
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

import type * as LocationModule from '../location'
import { type Location } from '../types'

type Subscriber = (value: any) => void

// Minimal synchronous stores to avoid ES module issues in Jest
jest.mock('svelte/store', () => {
  const writable = (value: any): any => {
    const subscribers = new Set<Subscriber>()
    return {
      set: (next: any) => {
        value = next
        subscribers.forEach((it) => {
          it(value)
        })
      },
      subscribe: (fn: Subscriber) => {
        subscribers.add(fn)
        fn(value)
        return () => subscribers.delete(fn)
      }
    }
  }
  const derived = (store: any, map: (value: any) => any): any => ({
    subscribe: (fn: Subscriber) =>
      store.subscribe((value: any) => {
        fn(map(value))
      })
  })
  const get = (store: any): any => {
    let result: any
    store.subscribe((value: any) => {
      result = value
    })()
    return result
  }
  return { writable, derived, get }
})
jest.mock('@hcengineering/analytics', () => ({ Analytics: { navigate: jest.fn() } }))
jest.mock('../popups', () => ({ closePopup: jest.fn() }))

const chat: Location = { path: ['workbench', 'ws', 'chunter', 'general'] }
const section: Location = { path: ['workbench', 'ws', 'notification'] }
const restored: Location = { path: ['workbench', 'ws', 'notification', 'doc'] }

async function traverse (delta: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.addEventListener(
      'popstate',
      () => {
        resolve()
      },
      { once: true }
    )
    history.go(delta)
  })
}

async function goBack (): Promise<void> {
  await traverse(-1)
}

async function goForward (): Promise<void> {
  await traverse(1)
}

describe.each([true, false])('location history, desktop: %s', (desktop) => {
  let ui: typeof LocationModule

  beforeEach(() => {
    jest.resetModules()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    localStorage.clear()
    history.pushState(null, '', '/')
    window.desktopPlatform = desktop
    ui = jest.requireActual<typeof LocationModule>('../location')
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should go back past a restored location', async () => {
    ui.navigate(chat)
    localStorage.setItem(`${ui.locationStorageKeyId}_notification`, JSON.stringify(restored))

    ui.navigate(section)
    const length = history.length
    ui.restoreLocation(ui.getLocation(), 'notification' as any)

    expect(ui.getCurrentLocation().path).toEqual(restored.path)
    expect(history.length).toBe(length)

    await goBack()
    expect(ui.getCurrentLocation().path).toEqual(chat.path)

    await goForward()
    expect(ui.getCurrentLocation().path).toEqual(restored.path)
  })

  it('should not save auth tokens', () => {
    ui.navigate({ path: ['login', 'auth'], query: { token: 'secret', navigateUrl: 'url' } })

    const key = ui.locationStorageKeyId
    const saved = { path: ['login', 'auth'], query: { navigateUrl: 'url' } }
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual(saved)
    expect(JSON.parse(localStorage.getItem(`${key}_auth`) ?? '{}')).toEqual(saved)
    // The login page still needs the token
    expect(ui.getCurrentLocation().query?.token).toBe('secret')
  })

  it('should save query and fragment', () => {
    const loc: Location = { ...chat, query: { message: 'id' }, fragment: 'panel' }
    ui.navigate(loc)

    expect(JSON.parse(localStorage.getItem(ui.locationStorageKeyId) ?? '{}')).toEqual(loc)
  })
})

describe('desktop popstate', () => {
  let ui: typeof LocationModule

  beforeEach(() => {
    jest.resetModules()
    jest.spyOn(console, 'log').mockImplementation(() => {})
    localStorage.clear()
    history.pushState(null, '', '/')
    window.desktopPlatform = true
    ui = jest.requireActual<typeof LocationModule>('../location')
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should save the last location when going back', async () => {
    ui.navigate(chat)
    ui.navigate(restored)

    await goBack()

    const key = ui.locationStorageKeyId
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual(chat)
    expect(JSON.parse(localStorage.getItem(`${key}_ws`) ?? '{}')).toEqual(chat)
  })

  it('should ignore history entries without state', () => {
    const onError = jest.fn((event: ErrorEvent) => {
      event.preventDefault()
    })
    window.addEventListener('error', onError)

    ui.navigate(chat)
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))

    window.removeEventListener('error', onError)
    expect(onError).not.toHaveBeenCalled()
    expect(ui.getCurrentLocation().path).toEqual(chat.path)
  })
})
