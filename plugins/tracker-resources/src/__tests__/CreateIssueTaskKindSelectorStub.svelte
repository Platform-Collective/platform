<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { onMount } from 'svelte'

  export let value: string | undefined

  onMount(() => {
    value = 'kind'
  })
</script>
