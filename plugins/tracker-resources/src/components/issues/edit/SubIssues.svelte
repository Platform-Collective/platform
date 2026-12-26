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
  import { Ref } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import { Issue, trackerId } from '@hcengineering/tracker'
  import {
    Button,
    IconScaleFull,
    Label,
    closeTooltip,
    getCurrentResolvedLocation,
    navigate,
    showPopup
  } from '@hcengineering/ui'
  import { createFilter, restrictionStore, setFilters, statusStore } from '@hcengineering/view-resources'
  import tracker from '../../../plugin'
  import { countCompletedSubIssues } from '../../../sub-issue-progress'
  import LinkSubIssueActionPopup from '../../LinkSubIssueActionPopup.svelte'
  import HierarchyAddPopup from '../HierarchyAddPopup.svelte'
  import QueryIssuesList from './QueryIssuesList.svelte'

  export let issue: Issue
  export let shouldSaveDraft: boolean = false

  export let focusIndex = -1

  const progressQuery = createQuery()
  // undefined while the sub-issues are read, to tell a pending answer from an empty one.
  let subIssues: Array<Pick<Issue, 'status'>> | undefined

  function updateSubIssues(issueId: Ref<Issue>, hasChildren: boolean): void {
    subIssues = hasChildren ? undefined : []
    if (hasChildren) {
      progressQuery.query(
        tracker.class.Issue,
        { attachedTo: issueId },
        (result) => {
          subIssues = result
        },
        // The progress needs the statuses of all sub-issues, also in an archived project.
        // The list below may be filtered.
        { projection: { _id: 1, attachedTo: 1, status: 1 }, showArchived: true }
      )
    } else {
      progressQuery.unsubscribe()
    }
  }

  $: issueId = issue._id
  $: hasChildren = issue.subIssues > 0
  $: updateSubIssues(issueId, hasChildren)
  // While the sub-issues are read, the counter of the issue decides whether the section is shown.
  $: progressPending = subIssues === undefined
  $: hasSubIssues = progressPending ? hasChildren : (subIssues?.length ?? 0) > 0
  $: total = subIssues?.length ?? 0
  $: completed = countCompletedSubIssues(subIssues ?? [], $statusStore.byId)

  /**
   * Sub-issue add chooser: same pattern as EditIssue's parent-chooser —
   * a single + button opens HierarchyAddPopup with two options, then
   * routes to CreateIssue (sub-issue prefilled with parentIssue: this)
   * or to LinkSubIssueActionPopup (pick an existing issue in this space
   * and attach it as a child). Eliminates the discoverability problem
   * the icon-only LinkExisting button had when collapsed under the
   * `hasSubIssues` slot-gate.
   */
  function openSubChooser(): void {
    showPopup(HierarchyAddPopup, { direction: 'sub' }, 'top', (mode?: 'create' | 'link') => {
      if (mode === 'link') {
        showPopup(LinkSubIssueActionPopup, { value: issue }, 'top')
      } else if (mode === 'create') {
        showPopup(tracker.component.CreateIssue, { space: issue.space, parentIssue: issue, shouldSaveDraft }, 'top')
      }
    })
  }
</script>

<QueryIssuesList
  adjustableColumns
  object={issue}
  query={{ attachedTo: issue._id }}
  createParams={{ space: issue.space, parentIssue: issue }}
  createLabel={tracker.string.AddSubIssues}
  customAddAction={openSubChooser}
  {hasSubIssues}
  {focusIndex}
  {shouldSaveDraft}
>
  <svelte:fragment slot="chevron">
    <span style:white-space="nowrap">
      {#if progressPending}
        <Label label={tracker.string.SubIssues} />
      {:else}
        <Label label={tracker.string.SubIssuesListProgress} params={{ completed, total }} />
      {/if}
    </span>
  </svelte:fragment>
  <svelte:fragment slot="buttons">
    {#if !$restrictionStore.disableNavigation}
      <Button
        icon={IconScaleFull}
        kind={'ghost'}
        disabled={!hasSubIssues}
        showTooltip={{ label: tracker.string.OpenSubIssues, direction: 'bottom' }}
        on:click={() => {
          const filter = createFilter(tracker.class.Issue, 'attachedTo', [issue._id])
          if (filter !== undefined) {
            closeTooltip()
            const loc = getCurrentResolvedLocation()
            loc.fragment = undefined
            loc.query = undefined
            loc.path = [...loc.path.slice(0, 2), trackerId, issue.space, 'issues']
            setFilters([filter], loc, tracker.class.Issue)
            navigate(loc)
          }
        }}
      />
    {/if}
  </svelte:fragment>
</QueryIssuesList>
