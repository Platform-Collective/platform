<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021, 2023 Hardcore Engineering Inc.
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
  import { Analytics } from '@hcengineering/analytics'
  import { Ref } from '@hcengineering/core'
  import { PlatformError, Severity, Status } from '@hcengineering/platform'
  import { Card, SpaceSelector, createQuery, getClient } from '@hcengineering/presentation'
  import { Component, Issue, Milestone, Project } from '@hcengineering/tracker'
  import ui, { Button, IconForward, Label, Spinner, Toggle, tooltip } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { createEventDispatcher, onMount } from 'svelte'
  import { componentStore } from '../../component'
  import tracker from '../../plugin'
  import { canCreateProject } from '../../projectPermissions'
  import {
    ComponentToUpdate,
    IssueToUpdate,
    collectIssueMove,
    collectIssues,
    moveIssueToSpace,
    validateIssueMoveAssignees
  } from '../../utils'
  import ProjectPresenter from '../projects/ProjectPresenter.svelte'
  import IssuePresenter from './IssuePresenter.svelte'
  import PriorityEditor from './PriorityEditor.svelte'
  import TitlePresenter from './TitlePresenter.svelte'
  import ComponentMovePresenter from './move/ComponentMovePresenter.svelte'
  import MilestoneMovePresenter from './move/MilestoneMovePresenter.svelte'
  import SelectReplacement from './move/SelectReplacement.svelte'
  import {
    getMilestoneMoveUpdate,
    getMissingMoveReplacements,
    type IssueMilestoneChoices,
    type MilestoneChoices
  } from './move/replacement'

  export let selected: Issue | Issue[]
  $: docs = Array.isArray(selected) ? selected : [selected]

  const client = getClient()
  const dispatch = createEventDispatcher()
  const hierarchy = client.getHierarchy()

  let canCreate = false
  onMount(() => {
    void canCreateProject()
      .then((allowed) => {
        canCreate = allowed
      })
      .catch(Analytics.handleError)
  })

  let targetProject: Project | undefined
  let originProject: Project | undefined
  let space: Ref<Project>

  $: {
    const doc = docs[0]
    if (space === undefined) {
      space = doc.space
    }
  }

  let processing = false

  async function createMissingComponent(c: Ref<Component>, project: Project): Promise<Ref<Component> | undefined> {
    const cur = $componentStore.get(c)
    if (cur === undefined) {
      return undefined
    }
    const components = $componentStore.filter((it) => it.space === project._id)
    const existing = components.find((c) => c.label === cur.label)
    if (existing !== undefined) {
      return existing._id
    }
    return await client.createDoc(cur._class, project._id, {
      label: cur.label,
      attachments: 0,
      description: cur.description,
      comments: 0,
      lead: cur.lead
    })
  }

  /** The milestone in the target project, or null, for every issue that has a milestone. */
  async function resolveMilestones(
    issues: Issue[],
    project: Project,
    choices: MilestoneChoices,
    issueChoices: IssueMilestoneChoices
  ): Promise<Map<Ref<Issue>, Ref<Milestone> | null>> {
    const result = new Map<Ref<Issue>, Ref<Milestone> | null>()
    const references = Array.from(new Set(issues.flatMap((it) => it.milestone ?? [])))
    if (references.length === 0) return result
    const [target, sources] = await Promise.all([
      client.findAll(tracker.class.Milestone, { space: project._id }),
      client.findAll(tracker.class.Milestone, { _id: { $in: references } })
    ])
    const current = [...target, ...sources.filter((it) => it.space !== project._id)]
    for (const issue of issues) {
      if (issue.milestone == null) continue
      const manual = issueChoices[issue._id]
      const choice = manual?.source === issue.milestone ? manual.value : choices[issue.milestone]
      const update = getMilestoneMoveUpdate(current, issue.milestone, project._id, choice)
      if (update === undefined) {
        throw new PlatformError(new Status(Severity.ERROR, tracker.string.SelectReplacement, {}))
      }
      result.set(issue._id, update.milestone)
    }
    return result
  }

  /** Show the issues that are about to be moved and prepare their attributes. */
  function refreshIssues(issues: Issue[], project: Project): void {
    const shown = new Map(toMove.map((it) => [it._id, it]))
    for (const issue of issues) {
      // A replacement chosen for another component no longer applies.
      if (shown.get(issue._id)?.component !== issue.component) issueToUpdate.delete(issue._id)
    }
    toMove = issues
    if (keepOriginalAttribytes) {
      setOriginalAttributes()
    } else {
      setReplacementAttributres(project)
    }
  }

  const moveAll = async () => {
    // The dialog stays reactive while the move is prepared, so work on what was confirmed.
    const project = targetProject
    if (project === undefined) {
      return
    }
    const milestoneChoices = { ...milestoneToUpdate }
    const issueChoices = { ...issueMilestoneChoices }
    processing = true
    try {
      const collected = await collectIssueMove(client, docs)
      refreshIssues(collected.issues, project)
      const componentChoices = { ...componentToUpdate }
      const resolvedComponents = new Map<Ref<Component>, Ref<Component> | undefined>()
      const resolveComponent = async (ref: Ref<Component>): Promise<Ref<Component> | undefined> => {
        if (!resolvedComponents.has(ref)) {
          resolvedComponents.set(ref, await createMissingComponent(ref, project))
        }
        return resolvedComponents.get(ref)
      }
      const updates = new Map(collected.issues.map((it) => [it._id, { ...issueToUpdate.get(it._id) }]))
      validateIssueMoveAssignees(project, collected.issues, updates)
      const newMilestones = await resolveMilestones(collected.issues, project, milestoneChoices, issueChoices)
      if (space !== project._id) {
        throw new PlatformError(new Status(Severity.ERROR, tracker.string.MoveIssuesFailed, {}))
      }
      for (const issue of collected.issues) {
        const upd: IssueToUpdate = updates.get(issue._id) ?? {}

        // A parent that stays behind is dropped, one that moves along is kept.
        if (issue.attachedTo !== tracker.ids.NoParent && !updates.has(issue.attachedTo)) {
          upd.attachedTo = tracker.ids.NoParent
          upd.attachedToClass = tracker.class.Issue
        }

        if (issue.component !== undefined && issue.component !== null) {
          if (!upd.useComponent) {
            const newComponent = componentChoices[issue.component]
            if (newComponent !== undefined) {
              if (newComponent.create) {
                upd.component = (await resolveComponent(newComponent.ref)) ?? null
              } else {
                upd.component = newComponent.ref
              }
            }
          } else if (upd.createComponent) {
            upd.component = (await resolveComponent(issue.component)) ?? null
          }
        }

        const milestone = newMilestones.get(issue._id)
        if (milestone !== undefined) upd.milestone = milestone
        updates.set(issue._id, upd)
      }

      await moveIssueToSpace(client, docs, project, updates, collected)
      dispatch('close')
    } finally {
      processing = false
    }
  }

  const targetSpaceQuery = createQuery()
  const originSpaceQuery = createQuery()

  let issueToUpdate = new Map<Ref<Issue>, IssueToUpdate>()
  let componentToUpdate: Record<Ref<Component>, ComponentToUpdate | undefined> = {}
  let milestoneToUpdate: MilestoneChoices = {}
  let issueMilestoneChoices: IssueMilestoneChoices = {}

  // The choices are milestones of the selected project.
  $: if (space !== undefined) {
    resetMilestoneChoices()
  }

  function resetMilestoneChoices(): void {
    milestoneToUpdate = {}
    issueMilestoneChoices = {}
  }

  $: targetSpaceQuery.query(tracker.class.Project, { _id: space }, (res) => {
    ;[targetProject] = res
  })

  $: originSpaceQuery.query(tracker.class.Project, { _id: docs[0].space }, (res) => {
    ;[originProject] = res
  })

  let toMove: Issue[] = []
  let loading = true
  $: {
    collectIssues(client, docs).then((res) => {
      toMove = res
      loading = false
    })
  }

  $: if (keepOriginalAttribytes) {
    setOriginalAttributes()
  } else if (targetProject !== undefined) {
    setReplacementAttributres(targetProject)
  }

  const componentQuery = createQuery()
  let components: Component[] = []
  $: componentQuery.query(tracker.class.Component, {}, (res) => {
    components = res
  })

  const milestoneQuery = createQuery()
  let milestones: Milestone[] = []
  $: milestoneQuery.query(tracker.class.Milestone, {}, (res) => {
    milestones = res
  })
  $: if (targetProject !== undefined) {
    const projectId = targetProject._id
    const available = new Set(milestones.filter((it) => it.space === projectId).map((it) => it._id))
    let changed = false
    for (const [source, choice] of Object.entries(milestoneToUpdate)) {
      if (choice != null && !available.has(choice)) {
        delete milestoneToUpdate[source as Ref<Milestone>]
        changed = true
      }
    }
    for (const [issue, choice] of Object.entries(issueMilestoneChoices)) {
      if (choice?.value != null && !available.has(choice.value)) {
        delete issueMilestoneChoices[issue as Ref<Issue>]
        changed = true
      }
    }
    if (changed) {
      milestoneToUpdate = { ...milestoneToUpdate }
      issueMilestoneChoices = { ...issueMilestoneChoices }
    }
  }
  $: missingMilestones =
    targetProject !== undefined
      ? getMissingMoveReplacements(
          toMove.flatMap((it) => it.milestone ?? []),
          milestones,
          targetProject._id
        )
      : []

  let keepOriginalAttribytes: boolean = false
  let showManageAttributes: boolean = false
  let canMove = false
  $: {
    const project = targetProject
    canMove =
      !loading &&
      project !== undefined &&
      project._id === space &&
      docs[0]?.space !== space &&
      toMove.every((issue) => {
        if (issue.milestone == null) return true
        const manual = issueMilestoneChoices[issue._id]
        const choice = manual?.source === issue.milestone ? manual.value : milestoneToUpdate[issue.milestone]
        return getMilestoneMoveUpdate(milestones, issue.milestone, project._id, choice) !== undefined
      })
  }
  $: isManageAttributesAvailable = issueToUpdate.size > 0 && docs[0]?.space !== targetProject?._id

  function setOriginalAttributes() {
    for (const issue of toMove) {
      const upd = issueToUpdate.get(issue._id) ?? {}
      const validChoice =
        upd.useComponent === true &&
        (upd.createComponent === true || components.some((it) => it._id === upd.component && it.space === space))
      if (!validChoice) {
        upd.createComponent = false
        upd.useComponent = false
      }
      issueToUpdate.set(issue._id, upd)
    }
    for (const issue of toMove) {
      if (issue.component != null) {
        componentToUpdate[issue.component] = { ref: issue.component, create: true }
      }
    }

    for (const issue of toMove) {
      let upd = issueToUpdate.get(issue._id) ?? {}

      if (issue.component != null && upd.useComponent !== true) {
        upd = {
          ...upd,
          component: issue.component
        }
      }
      issueToUpdate.set(issue._id, upd)
    }
  }

  function setReplacementAttributres(currentSpace: Project) {
    for (const issue of toMove) {
      const upd = issueToUpdate.get(issue._id) ?? {}

      if (issue.component !== undefined) {
        const cur = components.find((it) => it._id === issue.component)

        if (cur !== undefined) {
          if (
            upd.component !== undefined &&
            components.find((it) => it._id === upd.component)?.space !== currentSpace._id
          ) {
            upd.component = undefined
          }
          if (upd.component === undefined) {
            upd.component = components.find((it) => it.space === currentSpace?._id && it.label === cur.label)?._id
          }
        }
      }

      issueToUpdate.set(issue._id, upd)
    }
  }

  $: spaceQuery = originProject ? { type: originProject.type, archived: false } : { archived: false }
</script>

<Card
  label={showManageAttributes ? tracker.string.ManageAttributes : tracker.string.MoveIssues}
  okLabel={view.string.Move}
  okAction={moveAll}
  canSave={canMove}
  clearActionError={(status) => status.code === tracker.string.SelectReplacement}
  onCancel={() => dispatch('close')}
  backAction={() => {
    showManageAttributes = !showManageAttributes
  }}
  isBack={showManageAttributes}
  thinHeader
  accentHeader
  hideSubheader={showManageAttributes}
  hideContent={showManageAttributes}
  hideAttachments
  numberOfBlocks={showManageAttributes
    ? toMove.length
    : targetProject !== undefined &&
        (!keepOriginalAttribytes || missingMilestones.length > 0) &&
        docs[0]?.space !== targetProject?._id
      ? 1
      : 0}
  on:changeContent
>
  <svelte:fragment slot="title" let:label>
    {#if !showManageAttributes}
      <Label {label} />
      {#if Array.isArray(selected) && selected.length}
        <span class="content-dark-color ml-1-5">{selected.length}</span>
      {/if}
    {:else}
      <Label {label} />
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="subheader">
    {#if !showManageAttributes}
      <span class="content-halfcontent-color overflow-label" style:margin-top={'-.5rem'}>
        <Label label={tracker.string.MoveIssuesDescription} />
      </span>
    {/if}
  </svelte:fragment>

  {#if !showManageAttributes}
    <div class="flex-between">
      {#if targetProject !== undefined}
        <SpaceSelector
          _class={targetProject._class}
          query={spaceQuery}
          label={hierarchy.getClass(tracker.class.Project).label}
          bind:space
          create={canCreate && originProject !== undefined
            ? {
                component: tracker.component.CreateProject,
                label: tracker.string.CreateNewProject,
                props: { fixedProjectType: originProject.type }
              }
            : undefined}
          kind={'regular'}
          size={'large'}
          component={ProjectPresenter}
          defaultIcon={tracker.icon.Home}
          readonly={processing}
        />
        <Button
          label={tracker.string.ManageAttributes}
          iconRight={IconForward}
          kind={'ghost'}
          size={'small'}
          padding={'0 1rem'}
          disabled={!isManageAttributesAvailable}
          on:click={() => {
            if (!isManageAttributesAvailable) {
              return
            }
            showManageAttributes = !showManageAttributes
          }}
        />
      {/if}
    </div>
  {:else if loading}<Spinner />{/if}

  <svelte:fragment slot="blocks" let:block>
    {#if !showManageAttributes}
      {#if targetProject !== undefined}
        <SelectReplacement
          {components}
          {milestones}
          {targetProject}
          issues={toMove}
          showComponents={!keepOriginalAttribytes}
          disabled={processing}
          bind:componentToUpdate
          bind:milestoneToUpdate
        />
      {/if}
    {:else if toMove.length > 0 && targetProject}
      {@const issue = toMove[block]}
      {@const upd = issueToUpdate.get(issue._id) ?? {}}
      {@const originalComponent = components.find((it) => it._id === issue.component)}
      {@const targetComponent = components.find(
        (it) => it.space === targetProject?._id && it.label === originalComponent?.label
      )}
      {@const milestoneMissing = missingMilestones.some((it) => it.ref === issue.milestone)}
      {#key keepOriginalAttribytes}
        {#if issue.space !== targetProject._id && (upd.component !== undefined || milestoneMissing)}
          <div class="flex-row-center min-h-9 gap-1-5 content-color">
            <PriorityEditor value={issue} isEditable={false} kind={'list'} size={'small'} shouldShowLabel={false} />
            <IssuePresenter value={issue} disabled kind={'list'} />
            <TitlePresenter disabled value={issue} showParent={false} maxWidth={'7.5rem'} />
          </div>
          {#if upd.component !== undefined && targetComponent === undefined}
            {#key upd.component}
              <ComponentMovePresenter {issue} bind:issueToUpdate {targetProject} {components} disabled={processing} />
            {/key}
          {/if}
          {#if milestoneMissing && issue.milestone != null}
            <MilestoneMovePresenter
              {issue}
              bind:issueMilestoneChoices
              fallback={milestoneToUpdate[issue.milestone]}
              {targetProject}
              {milestones}
              disabled={processing}
            />
          {/if}
        {/if}
      {/key}
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="footer">
    <div
      class="flex-row-center gap-2"
      use:tooltip={{
        component: Label,
        props: { label: tracker.string.KeepOriginalAttributesTooltip }
      }}
    >
      <Toggle
        disabled={!isManageAttributesAvailable || processing}
        on:change={() => {
          keepOriginalAttribytes = !keepOriginalAttribytes
          if (!keepOriginalAttribytes) {
            componentToUpdate = {}
          }
        }}
      />
      <span class="lines-limit-2">
        <Label label={tracker.string.KeepOriginalAttributes} />
      </span>
    </div>
  </svelte:fragment>
  <svelte:fragment slot="buttons">
    <Button label={ui.string.Cancel} size={'large'} disabled={processing} on:click={() => dispatch('close')} />
  </svelte:fragment>
</Card>
