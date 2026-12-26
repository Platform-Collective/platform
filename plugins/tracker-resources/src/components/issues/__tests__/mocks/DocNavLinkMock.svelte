<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import NavLink from '@hcengineering/presentation/src/components/NavLink.svelte'

  export let object: unknown = undefined
  export let component: unknown = undefined
</script>

<NavLink href="http://localhost/issue" {...$$restProps}><slot /></NavLink>
