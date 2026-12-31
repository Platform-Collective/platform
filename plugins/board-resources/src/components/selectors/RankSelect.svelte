<script lang="ts">
  import { Card } from '@hcengineering/board'
  import { Ref, SortingOrder, Space, Status } from '@hcengineering/core'
  import { IntlString, translate } from '@hcengineering/platform'
  import { createQuery } from '@hcengineering/presentation'
  import { makeRank } from '@hcengineering/task'
  import { DropdownLabels, DropdownTextItem, themeStore } from '@hcengineering/ui'
  import board from '../../plugin'

  export let object: Card
  export let label: IntlString
  export let state: Ref<Status>
  export let space: Ref<Space>
  export let selected: string
  export let isCopying: boolean = false

  let ranks: DropdownTextItem[] = []
  const tasksQuery = createQuery()
  function updateRanks(space: Ref<Space>, state: Ref<Status>): void {
    tasksQuery.query(
      board.class.Card,
      { space, status: state, isArchived: { $nin: [true] } },
      async (result) => {
        const filteredResult = isCopying ? result : result.filter((t) => t._id !== object._id)

        ;[ranks] = [...filteredResult, undefined].reduce<[DropdownTextItem[], Card | undefined]>(
          ([arr, prev], next) => [[...arr, { id: makeRank(prev?.rank, next?.rank), label: `${arr.length + 1}` }], next],
          [[], undefined]
        )

        let selectedRank = ranks.slice(-1)[0].id

        if (object.space === space && object.status === state) {
          const index = result.findIndex((t) => t._id === object._id)

          if (index !== -1) {
            selectedRank = isCopying ? ranks[index].id : object.rank

            ranks[index] = {
              id: selectedRank,
              label: await translate(board.string.Current, { label: ranks[index].label }, $themeStore.language)
            }
          }
        }

        selected = selectedRank
      },
      { sort: { rank: SortingOrder.Ascending } }
    )
  }

  $: updateRanks(space, state)
</script>

<DropdownLabels items={ranks} {label} bind:selected />
