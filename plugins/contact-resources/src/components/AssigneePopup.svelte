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
  import { DocumentQuery, FindOptions, FindResult, getObjectValue, Ref } from '@hcengineering/core'
  import { translateCB, type Asset, type IntlString } from '@hcengineering/platform'
  import presentation, { createQuery, getClient } from '@hcengineering/presentation'
  import { themeStore } from '@hcengineering/theme'
  import ui, {
    AnySvelteComponent,
    Button,
    EditWithIcon,
    Icon,
    IconCheck,
    IconSearch,
    Label,
    ListView,
    Spinner,
    checkAdaptiveMatching,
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
  export const restoreFocusOnClose = true

  $: showCategories = categories !== undefined && categories.length > 0

  let dialogLabel = ''
  $: translateCB(placeholder, placeholderParam ?? {}, $themeStore.language, (text) => {
    dialogLabel = text
  })

  let search: string = ''
  let contacts: Contact[] = []
  let dataLoading = true
  let loadFailed = false
  let categoriesRun = 0
  let resultVersion = 0
  let queryResult: FindResult<Contact> | undefined
  let activeRequest: { filter: DocumentQuery<Contact>, options: FindOptions<Contact> } | undefined
  let popupElement: HTMLDivElement
  let cancelFooter: HTMLDivElement
  let searchInput: EditWithIcon
  let selection = 0
  let list: ListView

  // Label of the group each listed person is shown in
  let personGroups = new Map<Ref<Person>, IntlString>()

  const dispatch = createEventDispatcher<{ close: Contact | null | undefined, dismiss: void, changeContent: void }>()
  const client = getClient()
  const query = createQuery()
  $: compact = checkAdaptiveMatching($deviceOptionsStore.size, 'sm')
  $: if (!compact && cancelFooter?.contains(document.activeElement) === true) {
    searchInput.focus()
  }
  $: nameSearch = getFieldSearch(client.getHierarchy(), contact.mixin.Employee, searchField, search)
  $: watchContacts(
    {
      ...(docQuery ?? {}),
      [searchField]: { $like: nameSearch.like },
      _id: { ...(typeof docQuery?._id === 'object' ? docQuery._id : {}), $nin: ignoreUsers }
    },
    { ...(options ?? {}), limit: 200, sort: { name: 1 }, total: true }
  )

  // True until the query has answered for the current search
  let queryPending = false

  function watchContacts(filter: DocumentQuery<Contact>, options: FindOptions<Contact>): void {
    const request = { filter, options }
    const hadFailed = loadFailed || (queryResult?.total ?? 0) < 0
    if (
      query.query<Contact>(
        contact.mixin.Employee,
        filter,
        (result) => {
          if (activeRequest !== request) return
          resultVersion++
          queryPending = false
          queryResult = result
        },
        options
      )
    ) {
      activeRequest = request
      queryPending = true
      loadFailed = false
      if (hadFailed) queryResult = undefined
    }
  }

  // Filter outside of the query callback: the live query is not re-run when only the client side part changes
  $: objects = (queryResult ?? []).filter((it) => {
    const value = getObjectValue(searchField, it)
    return nameSearch.matches(value) && (!queryPending || includesText(value, nameSearch.like.slice(1, -1)))
  })

  // While the query is pending its last result belongs to an older search, so the `%text%` pattern is checked here
  function includesText(value: unknown, text: string): boolean {
    return String(value ?? '')
      .toLowerCase()
      .includes(text.toLowerCase())
  }

  onDestroy(() => {
    activeRequest = undefined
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

  $: void updateCategories(queryResult, objects, categories, queryPending)

  async function updateCategories(
    result: FindResult<Contact> | undefined,
    objects: Contact[],
    categories: AssigneeCategory[] | undefined,
    pending: boolean
  ): Promise<void> {
    const run = ++categoriesRun
    if (result !== undefined) loadFailed = false

    // Both request paths ask for a total. A negative total therefore signals a failed read.
    if (result !== undefined && result.total < 0) {
      showContacts([], [])
      loadFailed = true
      dataLoading = false
      return
    }
    if (result === undefined && loadFailed && !pending) {
      showContacts([], [])
      dataLoading = false
      return
    }

    const refs = objects.map((e) => e._id)
    const suggestions: Array<[IntlString, Ref<Person>[]]> = []

    // Suggestions can take a while, people matching the search have to be selectable right away
    showContacts(objects, suggestions)
    dataLoading = true
    if (pending && objects.length === 0) return
    for (const category of categories ?? []) {
      try {
        suggestions.push([category.label, await category.func(refs)])
      } catch (err) {
        Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      }
      if (run !== categoriesRun) return
    }
    showContacts(objects, suggestions)
    dataLoading = pending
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
    const focusedOption = popupElement?.querySelector<HTMLButtonElement>('.menu-item:focus')
    const focusedId = focusedOption?.dataset.assignee
    personGroups = groups
    contacts = order.flatMap((ref) => byId.get(ref) ?? [])
    if (focusedId !== undefined && !contacts.some((person) => person._id === focusedId)) searchInput.focus()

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

  async function retry(): Promise<void> {
    const request = activeRequest
    if (request === undefined) return
    searchInput.focus()
    const version = resultVersion
    queryPending = true
    loadFailed = false
    queryResult = undefined
    try {
      // The live query can still cache the failed result. Bypass that cache for the retry
      // while keeping the subscription for changes to eligible employees.
      const result = await client.client.findAll(contact.mixin.Employee, request.filter, request.options)
      if (request === activeRequest && version === resultVersion) {
        queryPending = false
        queryResult = result
      }
    } catch (error) {
      if (request !== activeRequest || version !== resultVersion) return
      queryPending = false
      dataLoading = false
      loadFailed = true
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    }
  }

  function handleSelection(index: number): void {
    if (loading || (queryPending && contacts[index] === undefined)) return
    // null clears the assignee, undefined means "cancelled"
    const result = resolveAssigneeSelection(contacts[index], selected, allowDeselect)
    dispatch('close', result)
  }

  function onKeydown(key: KeyboardEvent): void {
    if (key.code === 'Tab') {
      key.stopPropagation()
      return
    }
    if (key.isComposing || key.keyCode === 229) return
    const option = key.target instanceof Element ? key.target.closest('button') : null
    if (option !== null && !option.classList.contains('menu-item')) return
    if (key.code === 'ArrowUp' || key.code === 'ArrowDown') {
      key.stopPropagation()
      key.preventDefault()
      if (contacts.length === 0) return
      selection = Math.max(0, Math.min(contacts.length - 1, selection + (key.code === 'ArrowUp' ? -1 : 1)))
      list.select(selection)
      if (option !== null) popupElement.querySelectorAll<HTMLButtonElement>('.menu-item')[selection]?.focus()
    } else if (key.code === 'Enter' && option === null) {
      key.preventDefault()
      key.stopPropagation()
      handleSelection(selection)
    }
  }
</script>

<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<div
  class="selectPopup"
  bind:this={popupElement}
  class:compact
  role="dialog"
  aria-label={dialogLabel}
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
      bind:this={searchInput}
      icon={IconSearch}
      size="large"
      width="100%"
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
            {@const group = personGroups.get(contacts[item]._id)}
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
            type="button"
            class="menu-item withList w-full"
            class:selected={obj._id === selected}
            aria-pressed={obj._id === selected}
            data-assignee={obj._id}
            disabled={loading}
            on:focus={() => {
              selection = item
            }}
            on:click={() => handleSelection(item)}
          >
            <div class="flex-grow clear-mins">
              <UserInfo size="smaller" value={obj} {icon} wrap={compact} />
            </div>
            {#if allowDeselect && selected}
              {#if loading && obj._id === selected}
                <Spinner size="small" />
              {:else}
                <div class="check">
                  {#if obj._id === selected}
                    <div use:tooltip={{ label: titleDeselect ?? presentation.string.Deselect }}>
                      <Icon icon={IconCheck} size="small" />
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
  {#if loadFailed}
    <div class="footer" role="alert">
      <Label label={contact.string.AssigneeLoadFailed} />
      <Button label={contact.string.RetryAssigneeLoad} on:click={retry} />
    </div>
  {/if}
  {#if compact}
    <div class="footer" bind:this={cancelFooter}>
      <Button label={ui.string.Cancel} disabled={loading} on:click={() => dispatch('dismiss')} />
    </div>
  {:else}
    <div class="menu-space" />
  {/if}
</div>

<style lang="scss">
  .selectPopup {
    min-height: 0;

    &.compact {
      max-height: min(22rem, 80dvh);
      min-width: 0;
      max-width: min(17rem, calc(100vw - 2rem));

      &.width-40 {
        width: min(40rem, calc(100vw - 2rem)) !important;
      }

      :global(input) {
        font-size: 16px;
      }

      :global(button) {
        min-height: 44px;
      }

      .menu-item {
        height: auto;
      }
    }
  }

  .menu-item:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }

  .footer {
    flex-shrink: 0;
    padding: 0.5rem;
  }

  .plainContainer {
    color: var(--caption-color);
    background-color: var(--theme-bg-color);
    border: 1px solid var(--button-border-color);
    border-radius: 0.25rem;
    box-shadow: none;
  }
</style>
