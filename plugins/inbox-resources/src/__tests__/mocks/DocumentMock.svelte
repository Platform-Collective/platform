<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import activity from '@hcengineering/activity'
  import { getResource } from '@hcengineering/platform'

  export let props: { _id: string, _class: string }

  let boundary: HTMLElement | undefined

  $: object = { _id: props._id, _class: props._class, space: 'workspace', references: 0 }
</script>

<!-- The opened document. Only its activity feed matters here. -->
<div class="document" bind:this={boundary}>
  {#await getResource(activity.component.Activity) then feed}
    <svelte:component this={feed} {object} {boundary} showCommenInput={false} focusIndex={1000} />
  {/await}
</div>
