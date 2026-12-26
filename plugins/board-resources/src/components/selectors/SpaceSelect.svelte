<script lang="ts">
  import { Card } from '@hcengineering/board'
  import { Ref, Space } from '@hcengineering/core'
  import { IntlString, translate } from '@hcengineering/platform'
  import { createQuery } from '@hcengineering/presentation'
  import { DropdownLabels, DropdownTextItem, themeStore } from '@hcengineering/ui'
  import board from '../../plugin'

  export let object: Card
  export let label: IntlString
  export let selected: Ref<Space>

  let spaces: DropdownTextItem[] = []
  const spacesQuery = createQuery()
  spacesQuery.query(board.class.Board, {}, async (result) => {
    spaces = result.map(({ _id, name }) => ({ id: _id, label: name }))
    const current = spaces.find(({ id }) => id === object.space)
    if (current !== undefined) {
      current.label = await translate(board.string.Current, { label: current.label }, $themeStore.language)
    }
  })
</script>

<DropdownLabels items={spaces} {label} bind:selected />
