<script lang="ts">
  import { Card } from '@hcengineering/board'
  import { Class, FindOptions, Ref } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import task, { getStates, Project } from '@hcengineering/task'
  import tags from '@hcengineering/tags'
  import { typeStore } from '@hcengineering/task-resources'
  import { statusStore, TableBrowser } from '@hcengineering/view-resources'
  import board from '../plugin'

  export let _class: Ref<Class<Card>>
  export let space: Ref<Project>
  export let options: FindOptions<Card> | undefined

  const isArchived = { $ne: true }
  const query = createQuery()
  let project: Project | undefined
  $: query.query(task.class.Project, { _id: space }, (result) => {
    project = result[0]
  })
  $: states = getStates(project, $typeStore, $statusStore.byId).map(({ _id }) => _id)
</script>

<TableBrowser
  {_class}
  config={[
    'title',
    'status',
    {
      key: '',
      presenter: tags.component.TagsPresenter,
      label: board.string.Labels,
      sortingKey: 'labels',
      props: {
        _class: board.class.Card,
        key: 'labels'
      }
    },
    'startDate',
    'dueDate',
    { key: 'members', presenter: board.component.UserBoxList, label: board.string.Members, sortingKey: 'members' },
    'modifiedOn'
  ]}
  {options}
  query={{ space, isArchived, status: { $in: states } }}
/>
