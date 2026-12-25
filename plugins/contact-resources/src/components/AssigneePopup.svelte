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
  import { Analytics } from '@hcengineering/analytics'
  import { Contact, getCurrentEmployee, getFieldSearch, Person } from '@hcengineering/contact'
  import { DocumentQuery, FindOptions, getObjectValue, Ref } from '@hcengineering/core'
  import type { Asset, IntlString } from '@hcengineering/platform'
  import presentation, { createQuery, getClient } from '@hcengineering/presentation'
  import {
    AnySvelteComponent,
    EditWithIcon,
    FocusHandler,
    Icon,
    IconCheck,
    IconSearch,
    Label,
    ListView,
    Spinner,
    createFocusManager,
    deviceOptionsStore,
    resizeObserver,
    tooltip
  } from '@hcengineering/ui'
  import { createEventDispatcher, onDestroy, tick } from 'svelte'
  import { AssigneeCategory } from '../assignee'
  import contact from '../plugin'
  import UserInfo from './UserInfo.svelte'
  import { resolveAssigneeSelection } from './assignee-selection'

  export let options: FindOptions<Contact> | undefined = undefined
  export let selected: Ref<Person> | undefined
  export let docQuery: DocumentQuery<Contact> | undefined = undefined
  export let categories: AssigneeCategory[] | undefined = undefined
  export let allowDeselect = true
  export let titleDeselect: IntlString | undefined
  export let placeholder: IntlString = presentation.string.Search
  export let placeholderParam: any | undefined = undefined
  export let ignoreUsers: Ref<Person>[] = []
  export let shadows: boolean = true
  export let width: 'medium' | 'large' | 'full' = 'medium'
  export let searchField: string = 'name'
  export let icon: Asset | AnySvelteComponent | undefined = undefined
  export let loading = false

  $: showCategories = categories !== undefined && categories.length > 0

  let search: string = ''
  let objects: Contact[] = []
  let queryResult: Contact[] = []
  let contacts: Contact[] = []

  // Label of the group each listed person is shown in
  let personGroups = new Map<Ref<Person>, IntlString>()

  const dispatch = createEventDispatcher()
  const query = createQuery()

  $: nameSearch = getFieldSearch(getClient().getHierarchy(), contact.mixin.Employee, searchField, search)
  // True until the query has answered for the current search
  let queryPending = false
  $: if (
    query.query<Contact>(
      contact.mixin.Employee,
      {
        ...(docQuery ?? {}),
        [searchField]: { $like: nameSearch.like },
        _id: {
          ...(typeof docQuery?._id === 'object' ? docQuery._id : {}),
          $nin: ignoreUsers
        }
      },
      (result) => {
        queryPending = false
        queryResult = result
      },
      { ...(options ?? {}), limit: 200, sort: { name: 1 } }
    )
  ) {
    queryPending = true
  }

  // Filter outside of the query callback: the live query is not re-run when only the client side part changes
  $: objects = queryResult.filter((it) => {
    const value = getObjectValue(searchField, it)
    return nameSearch.matches(value) && (!queryPending || includesText(value, nameSearch.like.slice(1, -1)))
  })

  // While the query is pending its last result belongs to an older search, so the `%text%` pattern is checked here
  function includesText(value: unknown, text: string): boolean {
    return String(value ?? '')
      .toLowerCase()
      .includes(text.toLowerCase())
  }

  let dataLoading = false
  let selection = 0
  let list: ListView

  // Only the latest run may publish its groups, an older one can finish later
  let categoriesRun = 0
  onDestroy(() => {
    categoriesRun++
  })

  // Once someone points at the list, its rows must not move away from under the pointer until the next search
  let keepOrder = false
  $: allowReorder(search)
  function allowReorder(_search: string): void {
    keepOrder = false
  }
  function holdOrder(): void {
    keepOrder = true
  }

  $: void updateCategories(objects, categories)

  async function updateCategories(objects: Contact[], categories: AssigneeCategory[] | undefined): Promise<void> {
    const run = ++categoriesRun
    const refs = objects.map((e) => e._id)
    const suggestions: Array<[IntlString, Ref<Person>[]]> = []

    // Suggestions can take a while, people matching the search have to be selectable right away
    showContacts(objects, suggestions)
    dataLoading = true
    for (const category of categories ?? []) {
      try {
        suggestions.push([category.label, await category.func(refs)])
      } catch (err) {
        Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      }
      if (run !== categoriesRun) return
    }
    showContacts(objects, suggestions)
    dataLoading = false
  }

  function showContacts(objects: Contact[], suggestions: Array<[IntlString, Ref<Person>[]]>): void {
    const byId = new Map(objects.map((e) => [e._id, e]))
    const groups = new Map<Ref<Person>, IntlString>()
    for (const [label, refs] of [
      [contact.string.CategoryCurrentUser, [getCurrentEmployee()]],
      [contact.string.Assigned, selected ? [selected] : []],
      ...suggestions,
      [contact.string.CategoryOther, [...byId.keys()]]
    ] as Array<[IntlString, Ref<Person>[]]>) {
      for (const ref of refs) {
        if (byId.has(ref) && !groups.has(ref)) groups.set(ref, label)
      }
    }

    let order: Ref<Person>[] = [...groups.keys()]
    if (keepOrder) {
      const shown = contacts.map((e) => e._id).filter((ref) => groups.has(ref))
      for (const ref of shown) groups.set(ref, personGroups.get(ref) ?? contact.string.CategoryOther)
      order = [...new Set([...shown, ...order])]
    }

    const highlighted = contacts[selection]?._id
    personGroups = groups
    contacts = order.flatMap((ref) => byId.get(ref) ?? [])

    // Keep the highlighted person, not the row number
    const index = Math.max(
      contacts.findIndex((e) => e._id === highlighted),
      0
    )
    if (index !== selection) {
      selection = index
      void tick().then(() => {
        if (contacts.length > 0) list?.select(selection)
      })
    }
  }

  async function handleSelection(evt: Event | undefined, selection: number): Promise<void> {
    // null clears the assignee, undefined means "cancelled"
    const result = resolveAssigneeSelection(contacts[selection], selected, allowDeselect)
    selected = result?._id
    dispatch('close', result)
  }

  function onKeydown(key: KeyboardEvent): void {
    if (key.code === 'ArrowUp') {
      key.stopPropagation()
      key.preventDefault()
      list.select(selection - 1)
    }
    if (key.code === 'ArrowDown') {
      key.stopPropagation()
      key.preventDefault()
      list.select(selection + 1)
    }
    if (key.code === 'Enter') {
      key.preventDefault()
      key.stopPropagation()
      // Nobody matches yet, but the search is still running
      if (queryPending && contacts[selection] === undefined) return
      handleSelection(key, selection)
    }
  }
  const manager = createFocusManager()

  function toAny(obj: any): any {
    return obj
  }
</script>

<FocusHandler {manager} />

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="selectPopup"
  class:full-width={width === 'full'}
  class:plainContainer={!shadows}
  class:width-40={width === 'large'}
  on:keydown={onKeydown}
  use:resizeObserver={() => {
    dispatch('changeContent')
  }}
>
  <div class="header">
    <EditWithIcon
      icon={IconSearch}
      size={'large'}
      width={'100%'}
      autoFocus={!$deviceOptionsStore.isMobile}
      bind:value={search}
      {placeholder}
      {placeholderParam}
      loading={dataLoading}
      on:change
    />
  </div>
  <div class="scroll" on:pointermove={holdOrder} on:pointerdown={holdOrder} on:focusin={holdOrder}>
    <div class="box">
      <!-- Rows follow the person, so a press never ends on someone who took over the row -->
      <ListView
        bind:this={list}
        count={contacts.length}
        items={contacts}
        getKey={(row) => contacts[row]._id}
        bind:selection
      >
        <svelte:fragment slot="category" let:item>
          {#if showCategories}
            {@const obj = toAny(contacts[item])}
            {@const group = personGroups.get(obj._id)}
            <!-- {@const cl = hierarchy.getClass(contacts[item]._class)} -->
            {#if group !== undefined && (item === 0 || personGroups.get(contacts[item - 1]._id) !== group)}
              <!--Category for first item-->
              {#if item > 0}<div class="menu-separator" />{/if}
              <div class="menu-group__header flex-row-center category-box">
                <span class="overflow-label">
                  <Label label={group} />
                </span>
              </div>
            {/if}
          {/if}
        </svelte:fragment>
        <svelte:fragment slot="item" let:item>
          {@const obj = contacts[item]}
          <button
            class="menu-item withList no-focus w-full"
            class:selected={obj._id === selected}
            on:click={() => {
              handleSelection(undefined, item)
            }}
          >
            <div class="flex-grow clear-mins">
              <UserInfo size={'smaller'} value={obj} {icon} />
            </div>
            {#if allowDeselect && selected}
              {#if loading && obj._id === selected}
                <Spinner size={'small'} />
              {:else}
                <div class="check">
                  {#if obj._id === selected}
                    <div use:tooltip={{ label: titleDeselect ?? presentation.string.Deselect }}>
                      <Icon icon={IconCheck} size={'small'} />
                    </div>
                  {/if}
                </div>
              {/if}
            {/if}
          </button>
        </svelte:fragment>
      </ListView>
    </div>
  </div>
  <div class="menu-space" />
</div>

<style lang="scss">
  .plainContainer {
    color: var(--caption-color);
    background-color: var(--theme-bg-color);
    border: 1px solid var(--button-border-color);
    border-radius: 0.25rem;
    box-shadow: none;
  }
</style>
