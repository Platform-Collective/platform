<!-- SPDX-License-Identifier: EPL-2.0 -->

<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte'

  export let messages: unknown[] = []
  export let isNewestFirst = false

  const dispatch = createEventDispatcher<{ update: unknown[] }>()

  onMount(() => {
    dispatch('update', [{ _id: '0', collection: 'comments' }])
  })
</script>
