<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let object: unknown = undefined
  export let isHeader: boolean = true
  export let isAside: boolean = true
  export let isSub: boolean = true
  export let embedded: boolean = false
  export let allowClose: boolean = true
  export let withoutActivity: boolean = false
  export let withoutInput: boolean = false
  export let printAside: boolean = false
  export let adaptive: string = 'disabled'
  export let content: HTMLElement | undefined | null = undefined
  export let innerWidth: number = window.innerWidth
</script>

<div class="panelMock">
  <div class="panel-title">
    <slot name="title" />
  </div>
  <div class="panel-utils">
    <slot name="pre-utils" />
    <slot name="utils" />
  </div>
  <div class="panel-content" bind:this={content}>
    <slot />
  </div>
  <div class="panel-aside">
    <slot name="actions-label" />
    <slot name="custom-attributes" />
  </div>
</div>
