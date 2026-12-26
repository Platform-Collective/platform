<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { Menu } from '@hcengineering/ui'
  import type { Action } from '@hcengineering/ui'

  export let actions: Action[]
</script>

<Menu {actions}>
  <input slot="header" aria-label="Filter actions" />
</Menu>
