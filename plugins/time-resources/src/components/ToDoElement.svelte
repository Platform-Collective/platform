<!--
// Copyright © 2024 Hardcore Engineering Inc.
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
  import type { WithLookup } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import tags from '@hcengineering/tags'
  import {
    Component,
    getFormattedDate,
    IconInfo,
    IconMoreV2,
    Spinner,
    showPanel,
    Icon,
    tooltip,
    workspaceDateNotationStore
  } from '@hcengineering/ui'
  import { showMenu } from '@hcengineering/view-resources'
  import type { ToDo, WorkSlot } from '@hcengineering/time'
  import time from '@hcengineering/time'
  import ToDoDuration from './ToDoDuration.svelte'
  import WorkItemPresenter from './WorkItemPresenter.svelte'
  import ToDoCheckbox from './ToDoCheckbox.svelte'
  import ToDoPriorityPresenter from './ToDoPriorityPresenter.svelte'
  import IssuePlanningTooltip from './IssuePlanningTooltip.svelte'
  import type { IssuePlanningConstraints } from '../issue-planning'
  import type { ToDoPlanningValues } from '../todo-view'

  export let todo: WithLookup<ToDo>
  export let planned: boolean = true
  export let isNew: boolean = false
  /** Advisory blockers and start date of the attached issue, computed once for the whole list. */
  export let constraints: IssuePlanningConstraints | undefined = undefined
  /** Values the list is arranged by, shown instead of the own ones when they come from the issue. */
  export let planningValues: ToDoPlanningValues | undefined = undefined

  const client = getClient()
  $: isUnavailable = constraints !== undefined

  let updating: Promise<any> | undefined = undefined

  async function markDone(): Promise<void> {
    await updating
    updating = client.update(todo, { doneOn: todo.doneOn == null ? Date.now() : null })
    await updating
    updating = undefined
  }

  $: events = (todo.$lookup?.workslots ?? []) as WorkSlot[]

  let hovered = false
  async function onMenuClick(ev: MouseEvent): Promise<void> {
    hovered = true
    showMenu(ev, { object: todo }, () => {
      hovered = false
    })
  }

  function open(e: MouseEvent): void {
    showPanel(time.component.EditToDo, todo._id, todo._class, 'content')
  }

  $: isDone = todo.doneOn != null
  $: priority = planningValues?.priority ?? todo.priority
  $: dueDate = planningValues?.dueDate ?? todo.dueDate
  let dueDateLabel = ''
  $: {
    void $workspaceDateNotationStore
    dueDateLabel = dueDate == null ? '' : getFormattedDate(dueDate, { month: 'short', day: 'numeric' })
  }

  function onContextMenu(e: MouseEvent): void {
    showMenu(e, { object: todo })
  }
</script>

<button
  class="hulyToDoLine-container"
  class:hovered
  class:isDone
  class:isUnavailable
  use:tooltip={{ component: isUnavailable ? IssuePlanningTooltip : undefined, props: constraints ?? {} }}
  on:click|stopPropagation={open}
  on:contextmenu={onContextMenu}
>
  <div class="flex-row-center flex-grow flex-gap-2">
    <div class="hulyToDoLine-statusPriority" class:isNew>
      {#if updating !== undefined}
        <Spinner size={'small'} />
      {:else}
        <button class="hulyToDoLine-dragbox" on:contextmenu={onMenuClick}>
          <Icon icon={IconMoreV2} size={'small'} />
        </button>
        <ToDoPriorityPresenter value={priority} muted={isDone} />
      {/if}
    </div>
    <WorkItemPresenter {todo} kind={'todo-line'} withoutSpace />
    <div class="hulyToDoLine-title text-left font-regular-14 line-height-auto overflow-label">
      {todo.title}
    </div>
    {#if isUnavailable}
      <div class="secondary-textColor" aria-hidden="true">
        <Icon icon={IconInfo} size="small" />
      </div>
    {/if}
  </div>
  <div class="flex-row-top flex-no-shrink flex-gap-2">
    <div class="flex-row-center min-h-6 max-h-6 flex-gap-2">
      <Component
        is={tags.component.LabelsPresenter}
        props={{ object: todo, value: todo.labels, kind: 'todo-compact' }}
      />
    </div>
  </div>
  <div class="flex flex-no-shrink flex-gap-3 pl-2">
    {#if events.length > 0}
      <span class="font-regular-12 secondary-textColor">
        <ToDoDuration {events} />
      </span>
    {/if}
    {#if dueDate}
      <span class="font-regular-12 secondary-textColor">
        {dueDateLabel}
      </span>
    {/if}
  </div>
  <div class="hulyToDoLine-checkbox" class:updating>
    <ToDoCheckbox checked={isDone} {priority} on:value={markDone} />
  </div>
</button>
