<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import { EmployeeBox, getPersonRefByPersonIdCb } from '@hcengineering/contact-resources'
  import core, { Class, Doc, Mixin, Ref } from '@hcengineering/core'
  import { AttributeBarEditor, createQuery, getClient, KeyedAttribute } from '@hcengineering/presentation'
  import { Person } from '@hcengineering/contact'
  import tags from '@hcengineering/tags'
  import { taskTypeStore } from '@hcengineering/task-resources'
  import type { Issue } from '@hcengineering/tracker'
  import { Component, Label } from '@hcengineering/ui'
  import {
    getDocMixins,
    getFiltredKeys,
    isCollectionAttr,
    ObjectBox,
    restrictionStore
  } from '@hcengineering/view-resources'

  import tracker from '../../../plugin'
  import ComponentEditor from '../../components/ComponentEditor.svelte'
  import MilestoneEditor from '../../milestones/MilestoneEditor.svelte'
  import AssigneeEditor from '../AssigneeEditor.svelte'
  import DueDateEditor from '../DueDateEditor.svelte'
  import DeadlineEditor from '../DeadlineEditor.svelte'
  import PriorityEditor from '../PriorityEditor.svelte'
  import RelationEditor from '../RelationEditor.svelte'
  import IssueDependenciesPanel from '../IssueDependenciesPanel.svelte'
  import IssueTimer from '../timereport/IssueTimer.svelte'
  import StartDateEditor from '../StartDateEditor.svelte'
  import StatusEditor from '../StatusEditor.svelte'
  import SchedulingModeEditor from '../SchedulingModeEditor.svelte'
  import notification from '@hcengineering/notification'
  import { getIssueMixins } from './issue-mixins'
  import { filterRenderableAttributes } from './control-panel-sections'
  import PanelSection from './PanelSection.svelte'

  export let issue: Issue
  export let showAllMixins: boolean = false
  export let readonly = false

  const query = createQuery()
  let showIsBlocking = false
  let blockedBy: Doc[]
  $: query.query(tracker.class.Issue, { blockedBy: { _id: issue._id, _class: issue._class } }, (result) => {
    blockedBy = result
    showIsBlocking = result.length > 0
  })

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const ignoreKeys = [
    'title',
    'description',
    'priority',
    'status',
    'number',
    'assignee',
    'component',
    'startDate',
    'dueDate',
    // Rendered via dedicated DeadlineEditor below.
    'deadline',
    'milestone',
    'relations',
    'blockedBy',
    'identifier',
    // Rendered via dedicated SchedulingModeEditor below.
    'schedulingMode'
  ]

  let keys: KeyedAttribute[] = []

  function updateKeys(_class: Ref<Class<Issue>>, ignoreKeys: string[]): void {
    const filtredKeys = getFiltredKeys(hierarchy, _class, ignoreKeys)
    keys = filterRenderableAttributes(
      client,
      _class,
      filtredKeys.filter((key) => !isCollectionAttr(hierarchy, key))
    )
  }

  let mixins: Mixin<Doc>[] = []

  $: taskType = $taskTypeStore.get(issue.kind)
  $: _mixins = getIssueMixins(
    getDocMixins(issue, showAllMixins),
    taskType === undefined ? undefined : hierarchy.getClass(taskType.targetClass)
  )

  $: mixins = _mixins.find((p) => p._id === notification.mixin.Collaborators)
    ? _mixins
    : [..._mixins, hierarchy.getClass(notification.mixin.Collaborators)]

  const allowedCollections = ['collaborators']

  function getMixinKeys(mixin: Ref<Mixin<Doc>>): KeyedAttribute[] {
    const mixinClass = hierarchy.getClass(mixin)
    const filtredKeys = getFiltredKeys(
      hierarchy,
      mixin,
      [],
      hierarchy.isMixin(mixinClass.extends as Ref<Class<Doc>>) ? mixinClass.extends : issue._class
    )
    return filterRenderableAttributes(
      client,
      mixin,
      filtredKeys.filter((key) => !isCollectionAttr(hierarchy, key) || allowedCollections.includes(key.key))
    )
  }

  $: updateKeys(issue._class, ignoreKeys)
  let creatorPersonRef: Ref<Person> | undefined
  $: if (issue.createdBy !== undefined) {
    getPersonRefByPersonIdCb(issue.createdBy, (ref) => {
      creatorPersonRef = ref ?? undefined
    })
  } else {
    creatorPersonRef = undefined
  }
</script>

<div class="popupPanel-body__aside-grid">
  {#if issue.template?.template}
    <span class="labelOnPanel">
      <Label label={tracker.string.IssueTemplate} />
    </span>
    <ObjectBox
      _class={tracker.class.IssueTemplate}
      value={issue.template?.template}
      size={'small'}
      kind={'link'}
      width={'100%'}
      label={tracker.string.NoIssueTemplate}
      icon={tracker.icon.Issues}
      searchField={'title'}
      allowDeselect={true}
      showNavigate={false}
      readonly
      docProps={{ disabled: true }}
    />
  {/if}

  <PanelSection
    id="details"
    label={tracker.string.PanelSectionDetails}
    divider={issue.template?.template !== undefined}
  >
    <span class="labelOnPanel">
      <Label label={tracker.string.Status} />
    </span>

    <StatusEditor value={issue} size={'medium'} iconSize={'small'} shouldShowLabel isEditable={!readonly} />

    {#if issue.blockedBy?.length}
      <span class="labelTop">
        <Label label={tracker.string.BlockedBy} />
      </span>
      <RelationEditor value={issue} type="blockedBy" {readonly} disabled={$restrictionStore.disableNavigation} />
    {/if}
    {#if showIsBlocking}
      <span class="labelTop">
        <Label label={tracker.string.Blocks} />
      </span>
      <RelationEditor
        value={issue}
        type="isBlocking"
        {blockedBy}
        {readonly}
        disabled={$restrictionStore.disableNavigation}
      />
    {/if}
    {#if issue.relations?.length}
      <span class="labelTop">
        <Label label={tracker.string.Related} />
      </span>
      <RelationEditor value={issue} type="relations" {readonly} disabled={$restrictionStore.disableNavigation} />
    {/if}

    <IssueDependenciesPanel {issue} {readonly} />

    <span class="labelOnPanel">
      <Label label={tracker.string.Priority} />
    </span>
    <PriorityEditor value={issue} size={'medium'} shouldShowLabel isEditable={!readonly} width={'100%'} />

    <span class="labelOnPanel">
      <Label label={core.string.CreatedBy} />
    </span>
    <EmployeeBox
      value={creatorPersonRef}
      label={core.string.CreatedBy}
      kind={'link'}
      size={'medium'}
      avatarSize={'card'}
      width={'100%'}
      showNavigate={false}
      readonly
    />

    <span class="labelOnPanel">
      <Label label={tracker.string.Assignee} />
    </span>
    <AssigneeEditor object={issue} size={'medium'} avatarSize={'card'} width="100%" {readonly} />

    <span class="labelTop">
      <Label label={tracker.string.Labels} />
    </span>
    <Component
      is={tags.component.TagsAttributeEditor}
      props={{ object: issue, label: tracker.string.AddLabel, readonly }}
    />
  </PanelSection>

  <PanelSection id="planning" label={tracker.string.PanelSectionPlanning}>
    <span class="labelOnPanel">
      <Label label={tracker.string.Component} />
    </span>
    <ComponentEditor value={issue} space={issue.space} size={'medium'} isEditable={!readonly} />

    <span class="labelOnPanel">
      <Label label={tracker.string.Milestone} />
    </span>
    <MilestoneEditor value={issue} space={issue.space} size={'medium'} isEditable={!readonly} />
  </PanelSection>

  <PanelSection id="dates" label={tracker.string.PanelSectionDates}>
    <span class="labelOnPanel">
      <Label label={tracker.string.IssueStartDate} />
    </span>
    <StartDateEditor value={issue} width={'100%'} editable={!readonly} />

    <span class="labelOnPanel">
      <Label label={tracker.string.DueDate} />
    </span>
    <DueDateEditor value={issue} width={'100%'} editable={!readonly} />

    <span class="labelOnPanel">
      <Label label={tracker.string.Deadline} />
    </span>
    <DeadlineEditor value={issue} width={'100%'} editable={!readonly} />

    <span class="labelOnPanel">
      <Label label={tracker.string.SchedulingMode} />
    </span>
    <SchedulingModeEditor value={issue} width={'100%'} editable={!readonly} />
  </PanelSection>

  {#if keys.length > 0}
    <PanelSection id="attributes" label={tracker.string.PanelSectionAttributes}>
      {#each keys as key (typeof key === 'string' ? key : key.key)}
        <AttributeBarEditor
          {readonly}
          {key}
          identifier={issue.identifier}
          _class={issue._class}
          object={issue}
          showHeader={true}
          size={'medium'}
        />
      {/each}
    </PanelSection>
  {/if}

  {#each mixins as mixin (mixin._id)}
    {@const mixinKeys = getMixinKeys(mixin._id)}
    {#if mixinKeys.length}
      <PanelSection id={`mixin:${mixin._id}`} label={mixin.label}>
        {#each mixinKeys as key (typeof key === 'string' ? key : key.key)}
          <AttributeBarEditor
            {key}
            identifier={issue.identifier}
            _class={mixin._id}
            {readonly}
            object={hierarchy.as(issue, mixin._id)}
            showHeader={true}
            size={'medium'}
          />
        {/each}
      </PanelSection>
    {/if}
  {/each}

  {#if !readonly}
    <div class="divider" />
    <span class="labelOnPanel">
      <Label label={tracker.string.TimeSpendReports} />
    </span>
    <IssueTimer {issue} />
  {/if}
</div>
