<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts" generics="T">
  import type { Readable } from 'svelte/store'

  export let fields: Readable<T>
</script>

<slot value={$fields} />
