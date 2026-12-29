<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import type { DisplayActivityMessage } from '@hcengineering/activity'

  export let messages: DisplayActivityMessage[]
  const dispatch = createEventDispatcher<{ update: DisplayActivityMessage[] }>()
  $: dispatch('update', messages)
</script>
