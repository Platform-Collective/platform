<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import NavLink from '../components/NavLink.svelte'

  export let onClick: (event: MouseEvent) => void
  export let noSelect: boolean = false
</script>

<NavLink href="#issue" {onClick} {noSelect}>Issue title</NavLink>
