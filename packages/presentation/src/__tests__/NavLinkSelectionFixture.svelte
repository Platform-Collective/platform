<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import NavLink from '../components/NavLink.svelte'

  export let href: string | undefined = '#issue'
  export let onClick: ((event: MouseEvent) => void) | undefined = undefined
  export let noSelect: boolean = false
</script>

<NavLink {href} {onClick} {noSelect}>Issue title</NavLink>
