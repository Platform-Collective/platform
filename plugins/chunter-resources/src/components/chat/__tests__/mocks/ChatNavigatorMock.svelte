<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { chatSpy } from './chatSpy'

  export let object: { _id: string } | undefined
  export let currentSpecial: { id: string } | undefined

  const dispatch = createEventDispatcher<{ select: { object: unknown } }>()
  chatSpy.select = (selected) => {
    dispatch('select', { object: selected })
  }
</script>

<div class="chatNavigatorMock" data-special={currentSpecial?.id}>{object?._id ?? ''}</div>
