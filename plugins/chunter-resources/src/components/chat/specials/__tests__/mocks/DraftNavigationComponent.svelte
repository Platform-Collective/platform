<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import Drafts from '../../Drafts.svelte'
  import ChatWidget from '../../../../ChatWidget.svelte'
  import type { ChatWidgetTab } from '@hcengineering/chunter'
  import type { Widget } from '@hcengineering/workbench'

  export let is: string
  export let props: { tab?: ChatWidgetTab, height: string, width: string, widget: Widget }
</script>

{#if is === 'test-thread-widget'}
  <ChatWidget tab={props.tab} height={props.height} width={props.width} widget={props.widget} on:close />
{:else}
  <Drafts />
{/if}
