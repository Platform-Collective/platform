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

import type { AnyComponent, AnySvelteComponent } from '../types'

export interface ComponentLoadState {
  Ctor: any
  loading: boolean
  error: any
}

export interface ComponentLoaderOptions {
  // Resolves a resource id to a component (or a promise of it)
  getResource: (id: AnyComponent) => any
  // Called after every state change
  onState: (state: ComponentLoadState) => void
}

/**
 * Creates a loader that resolves the component to render and keeps
 * `Ctor`, `loading` and `error` consistent when `is` changes while
 * an earlier load is still pending or has failed.
 */
export function createComponentLoader (
  options: ComponentLoaderOptions
): (is: AnyComponent | AnySvelteComponent) => void {
  let counter = 0
  const state: ComponentLoadState = { Ctor: undefined, loading: false, error: undefined }
  const emit = (): void => {
    options.onState({ ...state })
  }

  return (_is) => {
    const current = ++counter
    // Drop stale state from any earlier load before starting a new one
    state.loading = false
    state.error = undefined
    if (_is == null) {
      state.Ctor = undefined
      state.error = new Error('is not defined')
      emit()
      return
    }
    if (typeof _is === 'string') {
      const component = options.getResource(_is)
      if (component instanceof Promise) {
        state.loading = true
        state.Ctor = undefined
        emit()
        void component
          .then((res) => {
            if (current === counter) {
              state.Ctor = res
              state.loading = false
              emit()
            }
          })
          .catch((err) => {
            if (current === counter) {
              state.loading = false
              state.error = err
              emit()
            }
          })
      } else {
        state.loading = false
        state.Ctor = component
        emit()
      }
    } else {
      state.loading = false
      state.error = undefined
      state.Ctor = _is
      emit()
    }
  }
}
