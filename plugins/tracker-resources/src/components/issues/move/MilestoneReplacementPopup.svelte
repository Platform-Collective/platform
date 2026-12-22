<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  import { Milestone } from '@hcengineering/tracker'
  import tracker from '../../../plugin'
  import { Icon, IconCheck, Label, Scroller } from '@hcengineering/ui'
  import MilestonePresenter from '../../milestones/MilestonePresenter.svelte'
  import type { MilestoneMoveChoice } from './replacement'

  export let milestones: Milestone[] | undefined
  export let selected: MilestoneMoveChoice | undefined

  const dispatch = createEventDispatcher<{ close: MilestoneMoveChoice }>()
</script>

{#if milestones !== undefined}
  <div class="selectPopup">
    <div class="menu-space" />
    <Scroller>
      <span class="ml-4">
        <Label label={tracker.string.Replacement} />
      </span>
      <div class="scroll">
        <div class="box">
          <button class="menu-item no-focus content-pointer-events-none" on:click={() => dispatch('close', null)}>
            <div class="flex-between w-full">
              <Label label={tracker.string.NoMilestone} />
              {#if selected === null}
                <Icon icon={IconCheck} size="small" />
              {/if}
            </div>
          </button>
          {#each milestones as milestone (milestone._id)}
            <button
              class="menu-item no-focus content-pointer-events-none"
              on:click={() => {
                dispatch('close', milestone._id)
              }}
            >
              <div class="flex-between w-full">
                <div class="flex-row-center">
                  <MilestonePresenter value={milestone} />
                </div>
                <div class="pointer-events-none">
                  {#if selected === milestone._id}
                    <Icon icon={IconCheck} size="small" />
                  {/if}
                </div>
              </div>
            </button>
          {/each}
        </div>
      </div>
    </Scroller>
    <div class="menu-space" />
  </div>
{/if}
