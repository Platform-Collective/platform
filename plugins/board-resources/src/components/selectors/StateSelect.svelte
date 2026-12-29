<script lang="ts">
  import type { Board, Card } from '@hcengineering/board'
  import { Ref, Space, Status } from '@hcengineering/core'
  import { IntlString, translate } from '@hcengineering/platform'
  import { createQuery } from '@hcengineering/presentation'
  import { typeStore } from '@hcengineering/task-resources'
  import { DropdownLabels, DropdownTextItem, Label, themeStore } from '@hcengineering/ui'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../../plugin'
  import { boardListsLoaded, getBoardLists } from '../../utils/ListUtils'

  export let object: Card
  export let label: IntlString
  export let selected: Ref<Status> | undefined
  export let space: Ref<Space>
  export let kind: Card['kind'] | undefined = undefined

  let project: Board | undefined
  let loaded = false
  let states: DropdownTextItem[] = []
  const spaceQuery = createQuery()
  $: spaceQuery.query(board.class.Board, { _id: space as Ref<Board> }, (result) => {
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
  $: options = getBoardLists(project, $typeStore, $statusStore.byId).filter(({ _id }) =>
    destinations.some((destination) => destination._id === _id)
  )
  $: ready = loaded && (project === undefined || boardListsLoaded(project, $typeStore, $statusStore.byId))
  $: if (ready) setOptions(options, $themeStore.language)
  $: kind = options.some(({ _id }) => _id === selected)
    ? (destinations.find(({ _id, taskType }) => _id === selected && taskType === object.kind)?.taskType ??
      destinations.find(({ _id }) => _id === selected)?.taskType)
    : undefined
</script>

<DropdownLabels items={states} {label} bind:selected />
{#if ready && options.length === 0}
  <p role="status">
    <Label label={destinations.length === 0 ? board.string.NoDestinationCardType : board.string.NoOpenList} />
  </p>
{/if}
