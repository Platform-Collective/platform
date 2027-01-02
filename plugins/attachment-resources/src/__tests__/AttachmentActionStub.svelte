<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { IntlString } from '@hcengineering/platform'

  export let label: IntlString
  export let action: (event: MouseEvent) => Promise<void> | void
</script>

<button
  data-testid={`action-${label}`}
  on:click={(event) => {
    event.stopPropagation()
    event.preventDefault()
    void action(event)
  }}
>
  {label}
</button>
