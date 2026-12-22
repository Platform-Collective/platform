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
  import attachment, { Attachment } from '@hcengineering/attachment'
  import { Doc, Ref } from '@hcengineering/core'
  import { PlatformError, Severity, Status } from '@hcengineering/platform'
  import { DraftController, draftsStore, getClient, deleteFile } from '@hcengineering/presentation'
  import { Component, Issue, IssueDraft, IssueParentInfo, Milestone, Project } from '@hcengineering/tracker'
  import { Button, ExpandCollapse, Scroller } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import { findUnassignedDraftChild, isIssueFieldRequired } from '../issue-field-requirements'
  import tracker from '../plugin'
  import { saveSubIssues } from '../save-sub-issues'
  import Collapsed from './icons/Collapsed.svelte'
  import Expanded from './icons/Expanded.svelte'
  import DraftIssueChildList from './templates/DraftIssueChildList.svelte'
  import { taskTypeStore } from '@hcengineering/task-resources'
  import { getTaskTypeStates } from '@hcengineering/task'
  import { statusStore } from '@hcengineering/view-resources'

  export let projectId: Ref<Project>
  export let project: Project | undefined
  export let milestone: Ref<Milestone> | null = null
  export let component: Ref<Component> | null = null
  export let subIssues: IssueDraft[] = []
  export let preserveDraftAttachments = false
  let lastProject = project
  let isCollapsed = false
  async function handleIssueSwap(ev: CustomEvent<{ fromIndex: number, toIndex: number }>) {
    if (subIssues) {
      const { fromIndex, toIndex } = ev.detail
      const [fromIssue] = subIssues.splice(fromIndex, 1)
      const leftPart = subIssues.slice(0, toIndex)
      const rightPart = subIssues.slice(toIndex)
      subIssues = [...leftPart, fromIssue, ...rightPart]
    }
  }
  $: onProjectChange(project)

  function onProjectChange(project: Project | undefined) {
    if (lastProject?._id === project?._id) return
    lastProject = project
    if (project === undefined) return
    subIssues.forEach((p) => {
      p.status = project.defaultIssueStatus
      p.space = project._id
    })
  }
  const client = getClient()
  // TODO: move to utils
  export async function save(parents: IssueParentInfo[], _id: Ref<Doc>, expectedProject = projectId): Promise<void> {
    const children = subIssues
    if (children.length === 0) return
    const target = project
    if (target?._id !== expectedProject) throw new Error('The sub-issue project changed during save')
    if (isIssueFieldRequired(target, 'assignee')) {
      const unassigned = findUnassignedDraftChild(children)
      if (unassigned !== undefined) {
        throw new PlatformError(
          new Status(Severity.ERROR, tracker.string.AssigneeRequiredForIssue, { issue: unassigned.title })
        )
      }
    }
    saved = true
    const statuses = getTaskTypeStates(children[0].kind, $taskTypeStore, $statusStore.byId)
    await saveSubIssues(client, target, children, parents, _id, statuses)
    for (const child of children) {
      await saveAttachments(child._id, target._id)
    }
  }

  async function saveAttachments(issue: Ref<Issue>, space: Ref<Project>): Promise<void> {
    const draftAttachments = $draftsStore[`${issue}_attachments`] as Record<Ref<Attachment>, Attachment> | undefined
    const files = Object.values(draftAttachments ?? {})
    if (files.length > 0) {
      const expected = new Map(files.map((file) => [file._id, file.file]))
      const existing = await client.findAll(attachment.class.Attachment, { _id: { $in: [...expected.keys()] } })
      if (
        existing.some(
          (file) =>
            file.attachedTo !== issue ||
            file.attachedToClass !== tracker.class.Issue ||
            file.space !== space ||
            expected.get(file._id) !== file.file
        )
      ) {
        throw new Error('A draft attachment ID belongs to another file')
      }
      const savedIds = new Set(existing.map(({ _id }) => _id))
      const pending = files.filter(({ _id }) => !savedIds.has(_id))
      if (pending.length > 0) {
        const operations = client
          .apply(issue, 'tracker.saveSubIssueAttachments')
          .notMatch(attachment.class.Attachment, {
            _id: { $in: pending.map(({ _id }) => _id) }
          })
        for (const file of pending) {
          await operations.addCollection(
            attachment.class.Attachment,
            space,
            issue,
            tracker.class.Issue,
            'attachments',
            file,
            file._id
          )
        }
        const result = await operations.commit()
        if (!result.result) throw new Error('Failed to save sub-issue attachments')
      }
    }
    await removeDraft(issue)
  }

  export function load(value: IssueDraft[]) {
    subIssues = value
  }
  let saved = false
  onDestroy(() => {
    if (!saved && !preserveDraftAttachments) {
      subIssues.forEach((st) => {
        removeDraft(st._id, true)
      })
    }
  })
  // TODO: move to utils
  export async function removeDraft(_id: string, removeFiles: boolean = false): Promise<void> {
    const draftAttachments = $draftsStore[`${_id}_attachments`]
    DraftController.remove(`${_id}_attachments`)
    if (removeFiles && draftAttachments) {
      for (const key in draftAttachments) {
        const attachment = draftAttachments[key as Ref<Attachment>]
        await deleteFile(attachment.file)
      }
    }
  }
</script>

<!-- TODO: check if sub issues list is empty in a parent component -->
{#if subIssues.length > 0}
  <div class="flex-between clear-mins">
    <Button
      width="min-content"
      icon={isCollapsed ? Collapsed : Expanded}
      size="small"
      kind="ghost"
      label={tracker.string.SubIssuesList}
      labelParams={{ subIssues: subIssues.length }}
      on:click={() => (isCollapsed = !isCollapsed)}
    />
  </div>

  <ExpandCollapse isExpanded={!isCollapsed} on:changeContent>
    <div class="flex-col flex-no-shrink max-h-30 list clear-mins" class:collapsed={isCollapsed}>
      <Scroller>
        <DraftIssueChildList
          {component}
          {milestone}
          assigneeRequired={isIssueFieldRequired(project, 'assignee')}
          bind:issues={subIssues}
          project={projectId}
          on:move={handleIssueSwap}
          on:update-issue
        />
      </Scroller>
    </div>
  </ExpandCollapse>
{/if}

<style lang="scss">
  .list {
    border-top: 1px solid var(--divider-color);
    &.collapsed {
      padding-top: 1px;
      border-top: none;
    }
  }
</style>
