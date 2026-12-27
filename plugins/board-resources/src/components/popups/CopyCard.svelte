<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte'
  import { Label, Status as StatusControl, TextArea } from '@hcengineering/ui'
  import core, { Class, Client, Doc, Ref, generateId, AttachedData, Sequence } from '@hcengineering/core'
  import { getResource, OK, Resource, Status } from '@hcengineering/platform'
  import { Card as Popup, getClient } from '@hcengineering/presentation'
  import { Card } from '@hcengineering/board'
  import tags from '@hcengineering/tags'
  import view from '@hcengineering/view'
  import board from '../../plugin'
  import SpaceSelect from '../selectors/SpaceSelect.svelte'
  import StateSelect from '../selectors/StateSelect.svelte'
  import RankSelect from '../selectors/RankSelect.svelte'
  import { ensureOpenDestination } from '../../utils/ListActionUtils'

  export let value: Card
  const client = getClient()

  const hierarchy = client.getHierarchy()
  const dispatch = createEventDispatcher<{ close: undefined }>()

  let inputRef: TextArea
  let title = value.title
  let status: Status = OK
  let selectedStatus: Card['status'] | undefined = value.status
  let selectedKind: Card['kind'] | undefined
  const selected = {
    space: value.space,
    rank: value.rank
  }

  async function copyCard(): Promise<void> {
    if (selectedStatus === undefined || selectedKind === undefined) return

    const { space, rank } = selected
    const cardStatus = selectedStatus
    const kind = selectedKind
    const cardTitle = title
    if (!(await ensureOpenDestination(client, space, cardStatus, board.string.CopyCard))) return
    const newCardId = generateId<Card>()
    const labels = await client.findAll(tags.class.TagReference, { attachedTo: value._id, collection: 'labels' })

    const sequence = await client.findOne(core.class.Sequence, { attachedTo: board.class.Card })
    if (sequence === undefined) {
      throw new Error('sequence object not found')
    }

    const incResult = await client.update(sequence, { $inc: { sequence: 1 } }, true)
    const number = (incResult as { object: Sequence }).object.sequence

    const copy: AttachedData<Card> = {
      status: cardStatus,
      number,
      identifier: `CARD-${number}`,
      kind,
      title: cardTitle,
      rank,
      assignee: null,
      description: '',
      members: [],
      location: '',
      startDate: value.startDate,
      dueDate: value.dueDate
    }

    const operations = client.apply(newCardId)
    await operations.addCollection(board.class.Card, space, space, board.class.Board, 'cards', copy, newCardId)
    for (const { title, color, tag } of labels) {
      await operations.addCollection(tags.class.TagReference, space, newCardId, board.class.Card, 'labels', {
        title,
        color,
        tag
      })
    }
    const result = await operations.commit()
    if (!result.result) throw new Error('Could not copy card')
    dispatch('close')
  }

  async function invokeValidate(
    action: Resource<<T extends Doc>(doc: T, client: Client) => Promise<Status>>
  ): Promise<Status> {
    const impl = await getResource(action)
    return await impl(value, client)
  }

  async function validate(doc: Card, _class: Ref<Class<Doc>>): Promise<void> {
    const clazz = hierarchy.getClass(_class)
    const validatorMixin = hierarchy.as(clazz, view.mixin.ObjectValidator)
    if (validatorMixin?.validator != null) {
      status = await invokeValidate(validatorMixin.validator)
    } else if (clazz.extends != null) {
      await validate(doc, clazz.extends)
    } else {
      status = OK
    }
  }

  $: if (selectedStatus !== undefined) validate({ ...value, ...selected, status: selectedStatus }, value._class)

  onMount(() => inputRef.focus())
</script>

<Popup
  label={board.string.CopyCard}
  canSave={status === OK && selectedStatus !== undefined && selectedKind !== undefined}
  okAction={copyCard}
  okLabel={board.string.CreateCard}
  on:close={() => {
    dispatch('close')
  }}
>
  <StatusControl {status} />
  <div class="ap-title">
    <Label label={board.string.Title} />
  </div>
  <div class="mt-2">
    <TextArea bind:this={inputRef} bind:value={title} />
  </div>
  <div class="ap-title">
    <Label label={board.string.CopyTo} />
  </div>
  <div class="w-full flex ml-2">
    <div style:flex-basis="10%" class="text-md">
      <Label label={board.string.Board} />
    </div>
    <SpaceSelect label={board.string.Board} object={value} bind:selected={selected.space} />
  </div>
  <div class="w-full flex ml-2">
    <div style:flex-basis="10%" class="text-md">
      <Label label={board.string.List} />
    </div>
    {#key selected.space}
      <StateSelect
        label={board.string.List}
        object={value}
        space={selected.space}
        bind:selected={selectedStatus}
        bind:kind={selectedKind}
      />
    {/key}
  </div>
  <div class="w-full flex ml-2">
    <div style:flex-basis="10%" class="text-md">
      <Label label={board.string.Position} />
    </div>
    {#if selectedStatus !== undefined}
      {#key selectedStatus}
        <RankSelect
          label={board.string.Position}
          object={value}
          state={selectedStatus}
          space={selected.space}
          bind:selected={selected.rank}
          isCopying={true}
        />
      {/key}
    {/if}
  </div>
</Popup>
