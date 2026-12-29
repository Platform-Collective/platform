<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Attachment } from '@hcengineering/attachment'
  import { createEventDispatcher } from 'svelte'

  export let value: Attachment
  export let removable = false
  export let showPreview = false

  const dispatch = createEventDispatcher<{ remove: Attachment }>()
</script>

<button class="remove-attachment" disabled={!removable} on:click={() => dispatch('remove', value)}>
  {showPreview ? value.name : ''}
</button>
