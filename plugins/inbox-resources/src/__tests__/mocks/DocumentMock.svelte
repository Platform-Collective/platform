<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import Activity from '../../../../activity-resources/src/components/Activity.svelte'

  export let props: { _id: string, _class: string }

  let boundary: HTMLElement | undefined

  $: object = { _id: props._id, _class: props._class, space: 'workspace', references: 0 }
</script>

<!-- The opened document. Only its activity feed matters here. -->
<div class="document" bind:this={boundary}>
  {#if boundary !== undefined}
    <Activity {object} {boundary} showCommenInput={false} focusIndex={1000} />
  {/if}
</div>
