<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import ui, { Button, Grid, IconArrowRight, Label, eventToHTMLElement, showPopup } from '@hcengineering/ui'
  import { Issue, Milestone, Project } from '@hcengineering/tracker'

  import tracker from '../../../plugin'
  import MilestonePresenter from '../../milestones/MilestonePresenter.svelte'
  import MilestoneReplacementPopup from './MilestoneReplacementPopup.svelte'
  import type { IssueMilestoneChoices, MilestoneMoveChoice } from './replacement'

  export let issue: Issue
  export let targetProject: Project
  export let issueMilestoneChoices: IssueMilestoneChoices
  export let fallback: MilestoneMoveChoice | undefined
  export let milestones: Milestone[]
  export let disabled = false

  $: current = milestones.find((it) => it._id === issue.milestone)
  $: manualChoice = issueMilestoneChoices[issue._id]
  $: choice = manualChoice !== undefined && manualChoice.source === issue.milestone ? manualChoice.value : fallback
  $: replacement = milestones.find((it) => it._id === choice && it.space === targetProject._id)

  function selectReplacement(event: MouseEvent): void {
    const source = issue.milestone
    if (source == null) return
    const issueId = issue._id
    const project = targetProject._id
    showPopup(
      MilestoneReplacementPopup,
      { milestones: milestones.filter((it) => it.space === project), selected: choice },
      eventToHTMLElement(event),
      (value: MilestoneMoveChoice | undefined) => {
        if (value !== undefined && project === targetProject._id) {
          issueMilestoneChoices = { ...issueMilestoneChoices, [issueId]: { source, value } }
        }
      }
    )
  }
</script>

{#if issue.milestone != null}
  <Grid rowGap={0.25} topGap>
    <div class="flex-between min-h-11">
      {#if current === undefined}
        <Label label={tracker.string.Milestone} />
      {:else}
        <MilestonePresenter value={current} disabled />
      {/if}
      <IconArrowRight size="small" fill="var(--theme-halfcontent-color)" />
    </div>
    <div class="flex-row-center min-h-11">
      <Button size="large" width="min-content" {disabled} on:click={selectReplacement}>
        <span slot="content" class="flex-row-center pointer-events-none">
          {#if choice === null}
            <Label label={tracker.string.NoMilestone} />
          {:else if replacement === undefined}
            <Label label={ui.string.NotSelected} />
          {:else}
            <MilestonePresenter value={replacement} disabled />
          {/if}
        </span>
      </Button>
    </div>
  </Grid>
{/if}
