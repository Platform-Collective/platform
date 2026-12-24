<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import ui, { getFormattedDate, Label, themeStore, workspaceDateNotationStore } from '@hcengineering/ui'
  import time from '../plugin'

  export let blockers: string[] = []
  export let startDate: number | undefined = undefined

  let formattedStartDate = ''
  $: {
    void $workspaceDateNotationStore
    formattedStartDate =
      startDate === undefined
        ? ''
        : getFormattedDate(
            startDate,
            { day: 'numeric', month: 'numeric', year: 'numeric' },
            $themeStore.language
          )
  }
</script>

<div class="flex-col flex-gap-1">
  {#if blockers.length > 0}
    <Label label={time.string.BlockedBy} params={{ issues: blockers.slice(0, 3).join(', ') }} />
  {/if}
  {#if blockers.length > 3}
    <Label label={ui.string.MoreCount} params={{ count: blockers.length - 3 }} />
  {/if}
  {#if startDate !== undefined}
    <Label label={time.string.StartsOn} params={{ date: formattedStartDate }} />
  {/if}
</div>
