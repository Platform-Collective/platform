<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let divScroll: HTMLElement | undefined | null = undefined

  const dispatch = createEventDispatcher<{ divScrollTop: number }>()

  function reportScroll (): void {
    dispatch('divScrollTop', divScroll?.scrollTop ?? 0)
  }

  // A browser shows the top of the content for a position it does not know. jsdom would keep NaN instead.
  function likeBrowser (node: HTMLElement): void {
    let top = 0
    Object.defineProperty(node, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number): void => {
        const position = Number(value)
        top = Number.isNaN(position) ? 0 : position
      }
    })
  }
</script>

<div class="scrollerMock" use:likeBrowser bind:this={divScroll} on:scroll={reportScroll}>
  <slot />
</div>
