<script lang="ts">
  import { Card } from '@hcengineering/board'
  import { Ref, Space, Status } from '@hcengineering/core'
  import { IntlString, translate } from '@hcengineering/platform'
  import { createQuery } from '@hcengineering/presentation'
  import task, { getStates, Project } from '@hcengineering/task'
  import { typeStore } from '@hcengineering/task-resources'
  import { DropdownLabels, DropdownTextItem, themeStore } from '@hcengineering/ui'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../../plugin'

  export let object: Card
  export let label: IntlString
  export let selected: Ref<Status> | undefined
  export let space: Ref<Space>

  let project: Project | undefined
  let states: DropdownTextItem[] = []
  const spaceQuery = createQuery()
  $: spaceQuery.query(task.class.Project, { _id: space as Ref<Project> }, (result) => {
    project = result[0]
  })

  function setOptions(options: Status[], language: string): void {
    const current = object.space === space ? options.find(({ _id }) => _id === object.status) : undefined
    selected = current?._id ?? options[0]?._id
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

  $: setOptions(getStates(project, $typeStore, $statusStore.byId), $themeStore.language)
</script>

<DropdownLabels items={states} {label} bind:selected />
