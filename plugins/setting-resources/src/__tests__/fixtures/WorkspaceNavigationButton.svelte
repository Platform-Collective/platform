<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { IntlString } from '@hcengineering/platform'
  import { Label } from '@hcengineering/ui'

  export let disabled = false
  export let label: IntlString | undefined = undefined
  export let dataId: string | undefined = undefined
</script>

<button type="button" {disabled} data-id={dataId} data-size={$$restProps.size} on:click>
  {#if label}<Label {label} />{/if}
  <slot name="content" />
</button>
