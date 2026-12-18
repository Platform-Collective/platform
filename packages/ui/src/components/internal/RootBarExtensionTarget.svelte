<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { AnyComponent, AnySvelteComponent } from '../../types'
  import { rootBarExtensionTargets } from './root-bar-extension-targets'

  export let position: 'left' | 'right'
  export let exclude: Array<AnyComponent | AnySvelteComponent> = []

  function register(
    element: HTMLElement,
    options: { position: 'left' | 'right', exclude: typeof exclude }
  ): {
    update: (options: { position: 'left' | 'right', exclude: typeof exclude }) => void
    destroy: () => void
  } {
    let currentPosition = options.position
    const unregister = (): void => {
      rootBarExtensionTargets.update((targets) => {
        if (targets[currentPosition]?.element !== element) return targets
        const next = { ...targets }
        delete next[currentPosition]
        return next
      })
    }
    const update = (next: typeof options): void => {
      if (currentPosition !== next.position) unregister()
      currentPosition = next.position
      rootBarExtensionTargets.update((targets) => ({
        ...targets,
        [currentPosition]: { element, exclude: next.exclude }
      }))
    }
    update(options)
    return { update, destroy: unregister }
  }
</script>

<div class="flex-row-center flex-gap-0-5 clear-mins" use:register={{ position, exclude }} />
