<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import activity from '@hcengineering/activity'
  import type { SvelteComponent } from 'svelte'

  import Activity from '../../components/Activity.svelte'

  export let is: string | undefined = undefined
  export let props: Record<string, unknown> = {}
  export let innerRef: SvelteComponent | undefined = undefined
</script>

<svelte:component this={is === activity.component.Activity ? Activity : undefined} bind:this={innerRef} {...props} />
