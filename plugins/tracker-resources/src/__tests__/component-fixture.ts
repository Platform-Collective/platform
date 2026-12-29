// SPDX-License-Identifier: EPL-2.0

/** Typed access to the shared component runtime, without relying on Node type declarations. */

export interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}

export type ComponentConstructor = new (options: {
  target: HTMLElement
  props: Record<string, unknown>
}) => MountedComponent

export interface ComponentRuntime {
  evaluate: (source: string, filename: string) => Record<string, unknown>
  load: (filename: string) => Record<string, unknown>
  modules: Map<string, unknown>
}

export const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

/** Absolute path of a file given relative to the running test file. */
export function besideTest (relativePath: string): string {
  const testPath = expect.getState().testPath ?? ''
  return testPath.slice(0, testPath.lastIndexOf('/') + 1) + relativePath
}
