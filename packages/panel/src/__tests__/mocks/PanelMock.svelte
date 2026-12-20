<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let isAside: boolean | undefined = undefined
  export let panelWidth: number = 0
  export let innerWidth: number = 0
  export let withoutTitle: boolean = false
  export let useMaxWidth: boolean | undefined = undefined
  export let selectedAside: string | boolean | undefined = undefined
</script>

<slot />
