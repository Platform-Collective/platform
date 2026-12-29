<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let messages: unknown[] = []
  export let isNewestFirst = true

  const dispatch = createEventDispatcher<{ update: unknown[] }>()

  // The real filter derives the visible rows with its controls. The feed itself is the visible result here.
  $: if (messages !== undefined) dispatch('update', messages)
</script>
