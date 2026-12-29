<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let count: number
  export let selection: number = 0
  export let getKey: (index: number) => string

  export function select(index: number): void {
    selection = index
  }
</script>

{#each Array.from({ length: count }, (_, index) => index) as item (getKey(item))}
  <slot name="item" {item} />
{/each}
