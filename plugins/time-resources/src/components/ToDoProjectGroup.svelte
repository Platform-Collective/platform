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
  import type { IntlString } from '@hcengineering/platform'
  import type { Project } from '@hcengineering/tracker'
  import type { ToDo, ToDoPriority } from '@hcengineering/time'
  import type { Ref } from '@hcengineering/core'
  import type { ToDosMode } from '..'
  import type { IssuePlanningConstraints } from '../issue-planning'
  import type { ToDoPlanningValues } from '../todo-view'
  import { AccordionItem, getPlatformColorDef, getPlatformColorForTextDef, themeStore } from '@hcengineering/ui'
  import { IconWithEmoji, getClient } from '@hcengineering/presentation'
  import { makeRank } from '@hcengineering/task'
  import tracker from '@hcengineering/tracker'
  import view from '@hcengineering/view'
  import ToDoDraggable from './ToDoDraggable.svelte'
  import ToDoElement from './ToDoElement.svelte'
  import time from '../plugin'
  import { dragging } from '../dragging'
  import { todoPriorities } from '../types'
  import Priority from './icons/Priority.svelte'

  export let todos: ToDo[]
  export let project: Project | false | undefined = undefined
  /** Set for a group of ToDos with the same priority instead of the same project. */
  export let priority: ToDoPriority | undefined = undefined
  export let mode: ToDosMode
  export let groupName: IntlString
  export let planningConstraints: Map<Ref<ToDo>, IssuePlanningConstraints> = new Map()
  export let planningValues: Map<Ref<ToDo>, ToDoPlanningValues> = new Map()
  export let reorderable: boolean = true

  const client = getClient()

  let projectId: string | false

  $: id =
    priority !== undefined
      ? `group:${groupName}_priority:${priority}`
      : project === undefined
        ? groupName
        : `group:${groupName}_project:${project === false ? 'none' : project?._id}`
  $: icon = project
    ? project.icon === view.ids.IconWithEmoji
      ? IconWithEmoji
      : (project.icon ?? tracker.icon.Home)
    : priority !== undefined
      ? Priority
      : undefined
  $: iconProps = project
    ? project.icon === view.ids.IconWithEmoji
      ? { icon: project.color }
      : {
          fill:
            project.color !== undefined && typeof project.color !== 'string'
              ? getPlatformColorDef(project.color, $themeStore.dark).icon
              : getPlatformColorForTextDef(project.name, $themeStore.dark).icon
        }
    : priority !== undefined
      ? { value: priority }
      : undefined
  $: title = project ? project.name : undefined
  $: label = title ? undefined : priority !== undefined ? todoPriorities[priority].label : time.string.WithoutProject
  $: projectId = project ? project._id : false

  $: draggingItem = $dragging.item
  $: draggingItemIndex = $dragging.itemIndex

  async function handleDrop(event: CustomEvent<{ event: DragEvent, index: number }>): Promise<void> {
    if (draggingItem === null || draggingItemIndex === null) return

    const droppingIndex = event.detail.index

    const [previousItem, nextItem] = [
      todos[draggingItemIndex < droppingIndex ? droppingIndex : droppingIndex - 1],
      todos[draggingItemIndex < droppingIndex ? droppingIndex + 1 : droppingIndex]
    ]

    const newRank = makeRank(previousItem?.rank, nextItem?.rank)
    await client.update(draggingItem, { rank: newRank })
  }
</script>

<AccordionItem {id} {icon} {iconProps} {title} {label} size={'medium'} nested hiddenHeader={project === false}>
  {#each todos as todo, index (todo._id)}
    <ToDoDraggable {todo} {index} {groupName} {projectId} {reorderable} on:drop={handleDrop}>
      <ToDoElement
        {todo}
        planned={mode !== 'unplanned'}
        constraints={planningConstraints.get(todo._id)}
        planningValues={planningValues.get(todo._id)}
      />
    </ToDoDraggable>
  {/each}
</AccordionItem>
