<script lang="ts">
  import { Card } from '@hcengineering/board'
  import { Ref, Space, Status } from '@hcengineering/core'
  import { IntlString, translate } from '@hcengineering/platform'
  import { createQuery } from '@hcengineering/presentation'
  import task, { getStates, Project } from '@hcengineering/task'
  import { typeStore } from '@hcengineering/task-resources'
  import { DropdownLabels, DropdownTextItem, Label, themeStore } from '@hcengineering/ui'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../../plugin'

  export let object: Card
  export let label: IntlString
  export let selected: Ref<Status> | undefined
  export let space: Ref<Space>
  export let kind: Card['kind'] | undefined = undefined

  let project: Project | undefined
  let loaded = false
  let states: DropdownTextItem[] = []
  const spaceQuery = createQuery()
  $: spaceQuery.query(task.class.Project, { _id: space as Ref<Project> }, (result) => {
    project = result[0]
    loaded = true
  })

  function setOptions(options: Status[], language: string): void {
    const current = object.space === space ? options.find(({ _id }) => _id === object.status) : undefined
    if (!options.some(({ _id }) => _id === selected)) {
      selected = current?._id ?? options[0]?._id
    }
    const items = options.map(({ _id, name }) => ({ id: _id, label: name }))
    states = items
    if (current !== undefined) {
      void translate(board.string.Current, { label: current.name }, language).then((label) => {
        if (states === items) {
          states = items.map((item) => (item.id === current._id ? { ...item, label } : item))
        }
      })
    }
  }

  $: workflow = project === undefined ? undefined : $typeStore.get(project.type)
  $: destinations = workflow?.statuses?.filter(({ taskType }) => workflow?.tasks?.includes(taskType) === true) ?? []
  $: options = getStates(project, $typeStore, $statusStore.byId).filter(({ _id }) =>
    destinations.some((destination) => destination._id === _id)
  )
  $: if (loaded) setOptions(options, $themeStore.language)
  $: kind = options.some(({ _id }) => _id === selected)
    ? (destinations.find(({ _id, taskType }) => _id === selected && taskType === object.kind)?.taskType ??
      destinations.find(({ _id }) => _id === selected)?.taskType)
    : undefined
</script>

<DropdownLabels items={states} {label} bind:selected />
{#if loaded && options.length === 0}
  <p role="status"><Label label={board.string.NoDestinationCardType} /></p>
{/if}
