<!--
// Copyright © 2023 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import { Ref } from '@hcengineering/core'
  import { Component, Issue, Milestone, Project } from '@hcengineering/tracker'
  import ui, { Button, Grid, IconArrowRight, Label, eventToHTMLElement, showPopup } from '@hcengineering/ui'

  import tracker from '../../../plugin'
  import { ComponentToUpdate } from '../../../utils'
  import ComponentPresenter from '../../components/ComponentPresenter.svelte'
  import ComponentRefPresenter from '../../components/ComponentRefPresenter.svelte'
  import MilestonePresenter from '../../milestones/MilestonePresenter.svelte'
  import ComponentReplacementPopup from './ComponentReplacementPopup.svelte'
  import MilestoneReplacementPopup from './MilestoneReplacementPopup.svelte'
  import { getMissingMoveReplacements, type MilestoneChoices, type MilestoneMoveChoice } from './replacement'

  export let targetProject: Project
  export let issues: Issue[]
  export let components: Component[] = []
  export let milestones: Milestone[] = []
  // Components keep their original values when the original attributes are kept, milestones cannot.
  export let showComponents = true
  export let componentToUpdate: Record<Ref<Component>, ComponentToUpdate | undefined>
  export let milestoneToUpdate: MilestoneChoices

  $: if (showComponents && targetProject !== undefined) {
    for (const i of issues) {
      if (i.component !== undefined && i.component !== null) {
        const cur = components.find((it) => it._id === i.component)
        if (cur !== undefined) {
          const component = componentToUpdate[i.component]
          if (
            component !== undefined &&
            components.find((it) => it._id === component.ref)?.space !== targetProject._id
          ) {
            componentToUpdate[cur._id] = undefined
          }
          if (component === undefined) {
            const componentRef = components.find((it) => it.space === targetProject?._id && it.label === cur.label)?._id
            if (componentRef !== undefined) {
              componentToUpdate[cur._id] = { ref: componentRef }
            }
          }
        }
      }
    }
  }

  $: missingComponents = (
    issues
      .filter((it) => it.component != null)
      .map((it) => components.find((cit) => cit._id === it.component)) as Component[]
  ).filter((it, idx, arr) => {
    const targetComponent = components.find((it2) => it2.space === targetProject._id && it2.label === it.label)

    return targetComponent === undefined && arr.indexOf(it) === idx
  })
  $: componentsToSelect = showComponents ? missingComponents : []
  $: missingMilestones = getMissingMoveReplacements(
    issues.flatMap((it) => it.milestone ?? []),
    milestones,
    targetProject._id
  )

  function selectMilestone(event: MouseEvent, source: Ref<Milestone>, selected: MilestoneMoveChoice | undefined): void {
    const project = targetProject._id
    showPopup(
      MilestoneReplacementPopup,
      { milestones: milestones.filter((it) => it.space === project), selected },
      eventToHTMLElement(event),
      (value: MilestoneMoveChoice | undefined) => {
        if (value !== undefined && project === targetProject._id) {
          milestoneToUpdate = { ...milestoneToUpdate, [source]: value }
        }
      }
    )
  }
</script>

{#if issues[0]?.space !== targetProject._id && (componentsToSelect.length > 0 || missingMilestones.length > 0)}
  <div class="caption-color mb-4">
    <Label label={tracker.string.SelectReplacement} />
  </div>

  <Grid rowGap={0.25} columnGap={2}>
    <div class="flex-row-center min-h-8 content-dark-color text-xs font-medium tracking-1px uppercase">
      <Label label={tracker.string.MissingItem} />
    </div>
    <div class="flex-row-center min-h-8 content-dark-color text-xs font-medium tracking-1px uppercase">
      <Label label={tracker.string.Replacement} />
    </div>
    {#each componentsToSelect as component}
      {@const componentRef = componentToUpdate[component._id]?.ref}
      <div class="flex-between min-h-11">
        <ComponentPresenter value={component} disabled />
        <IconArrowRight size={'small'} fill={'var(--theme-halfcontent-color)'} />
      </div>
      <div class="flex-row-center min-h-11">
        <Button
          size={'large'}
          width={'min-content'}
          on:click={(event) => {
            showPopup(
              ComponentReplacementPopup,
              {
                components: components.filter((it) => it.space === targetProject._id),
                original: component,
                selected: componentRef
              },
              eventToHTMLElement(event),
              (value) => {
                if (value !== undefined) {
                  const createComponent = typeof value === 'object'
                  const c = createComponent ? value.create : value
                  componentToUpdate = {
                    ...componentToUpdate,
                    [component._id]: { ref: c, create: createComponent }
                  }
                }
              }
            )
          }}
        >
          <span slot="content" class="flex-row-center pointer-events-none">
            <ComponentRefPresenter value={componentRef} />
          </span>
        </Button>
      </div>
    {/each}
    {#each missingMilestones as { ref, source } (ref)}
      {@const choice = milestoneToUpdate[ref]}
      {@const replacement = milestones.find((it) => it._id === choice && it.space === targetProject._id)}
      <div class="flex-between min-h-11">
        {#if source === undefined}
          <Label label={tracker.string.Milestone} />
        {:else}
          <MilestonePresenter value={source} disabled />
        {/if}
        <IconArrowRight size="small" fill="var(--theme-halfcontent-color)" />
      </div>
      <div class="flex-row-center min-h-11">
        <Button size="large" width="min-content" on:click={(event) => selectMilestone(event, ref, choice)}>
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
    {/each}
  </Grid>
{/if}
