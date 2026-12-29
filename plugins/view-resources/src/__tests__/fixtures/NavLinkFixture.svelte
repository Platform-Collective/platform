<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import NavLink from '../../components/navigator/NavLink.svelte'

  export let active: boolean
  export let onActivate: (event: MouseEvent) => void
</script>

<NavLink app="tracker" shrink={0} disabled={active}>
  <button type="button" on:click={onActivate}>Tracker</button>
</NavLink>
