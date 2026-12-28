<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { DisplayActivityMessage } from '@hcengineering/activity'
  import type { Doc } from '@hcengineering/core'
  import { Lazy } from '@hcengineering/ui'

  import ActivityMessagePresenter from './activity-message/ActivityMessagePresenter.svelte'

  export let message: DisplayActivityMessage
  export let object: Doc
  export let grouped: boolean
  export let highlighted: boolean
  export let eager = false
</script>

{#if highlighted || eager}
  <ActivityMessagePresenter
    value={message}
    doc={object}
    hideLink
    type={grouped ? 'short' : 'default'}
    isHighlighted={highlighted}
    withShowMore
  />
{:else}
  <Lazy>
    <ActivityMessagePresenter value={message} doc={object} hideLink type={grouped ? 'short' : 'default'} withShowMore />
  </Lazy>
{/if}
