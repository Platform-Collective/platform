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
  import { createEventDispatcher, onDestroy } from 'svelte'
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
  export const dismissOnBack = true
  export const restoreFocusOnClose = true

  $: showCategories = categories !== undefined && categories.length > 0

  let dialogLabel = ''
  $: translateCB(placeholder, placeholderParam ?? {}, $themeStore.language, (text) => {
    dialogLabel = text
  })

  let search: string = ''
  let contacts: Contact[] = []
  let categorizedPersons = new Map<Ref<Person>, AssigneeCategory>()
  let dataLoading = true
  let loadFailed = false
  let categoryGeneration = 0
  let resultVersion = 0
  let queryResult: FindResult<Contact> | undefined
  let activeRequest: { filter: DocumentQuery<Contact>, options: FindOptions<Contact> } | undefined
  let popupElement: HTMLDivElement
  let cancelFooter: HTMLDivElement
  let searchInput: EditWithIcon
  let selection = 0
  let list: ListView

  const dispatch = createEventDispatcher<{ close: Contact | null, dismiss: void, changeContent: void }>()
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
  $: void loadCategories(queryResult, nameSearch.matches, searchField, categories, selected)

  onDestroy(() => {
    activeRequest = undefined
    categoryGeneration++
  })

  function watchContacts(filter: DocumentQuery<Contact>, options: FindOptions<Contact>): void {
    const request = { filter, options }
    if (
      query.query<Contact>(
        contact.mixin.Employee,
        filter,
        (result) => {
          if (activeRequest !== request) return
          resultVersion++
          queryResult = result
        },
        options
      )
    ) {
      activeRequest = request
      queryResult = undefined
    }
  }

  async function loadCategories(
    result: FindResult<Contact> | undefined,
    matches: (value: unknown) => boolean,
    searchField: string,
    categories: AssigneeCategory[] | undefined,
    selected: Ref<Person> | undefined
  ): Promise<void> {
    const generation = ++categoryGeneration
    dataLoading = true
    loadFailed = false
    if (result === undefined) {
      contacts = []
      selection = 0
      return
    }

    try {
      // Both request paths ask for a total. A negative total therefore signals a failed read.
      if (result.total < 0) {
        contacts = []
        loadFailed = true
        return
      }

      const byRef = new Map(
        result.filter((person) => matches(getObjectValue(searchField, person))).map((person) => [person._id, person])
      )
      const refs = [...byRef.keys()]
      const categorized = new Map<Ref<Person>, AssigneeCategory>()
      const ordered: Contact[] = []
      const assigned: AssigneeCategory = {
        label: contact.string.Assigned,
        func: async () => (selected !== undefined ? [selected] : [])
      }
      for (const category of [currentUserCategory, assigned, ...(categories ?? []), otherCategory]) {
        const members = await category.func(refs)
        if (generation !== categoryGeneration) return
        for (const ref of members) {
          const person = byRef.get(ref)
          if (person === undefined || categorized.has(ref)) continue
          categorized.set(ref, category)
          ordered.push(person)
        }
      }
      const focusedOption = popupElement?.querySelector<HTMLButtonElement>('.menu-item:focus')
      const focusedId = focusedOption?.dataset.assignee
      if (focusedId !== undefined && !ordered.some((person) => person._id === focusedId)) searchInput.focus()
      categorizedPersons = categorized
      contacts = ordered
      selection = Math.max(0, Math.min(selection, ordered.length - 1))
    } catch (error) {
      if (generation !== categoryGeneration) return
      contacts = []
      loadFailed = true
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    } finally {
      if (generation === categoryGeneration) dataLoading = false
    }
  }

  async function retry(): Promise<void> {
    const request = activeRequest
    if (request === undefined) return
    searchInput.focus()
    const version = resultVersion
    queryResult = undefined
    try {
      // The live query can still cache the failed result. Bypass that cache for the retry
      // while keeping the subscription for changes to eligible employees.
      const result = await client.client.findAll(contact.mixin.Employee, request.filter, request.options)
      if (request === activeRequest && version === resultVersion) queryResult = result
    } catch (error) {
      if (request !== activeRequest || version !== resultVersion) return
      dataLoading = false
      loadFailed = true
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    }
  }

  const currentUserCategory: AssigneeCategory = {
    label: contact.string.CategoryCurrentUser,
    func: async () => {
      const employee = getCurrentEmployee()
      return [employee]
    }
  }

  const otherCategory: AssigneeCategory = {
    label: contact.string.CategoryOther,
    func: async (val: Ref<Contact>[]) => {
      return val
    }
  }

  $: optionKey = contacts.map((person) => person._id)

  function handleSelection(index: number): void {
    if (dataLoading || loading || contacts[index] === undefined) return
    const result = resolveAssigneeSelection(contacts[index], selected, allowDeselect)
    if (result !== undefined) dispatch('close', result)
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
  <div class="scroll">
    <div class="box">
      <ListView bind:this={list} count={contacts.length} getKey={(index) => optionKey[index]} bind:selection>
        <svelte:fragment slot="category" let:item>
          {#if showCategories}
            {@const category = categorizedPersons.get(contacts[item]._id)}
            {#if category !== undefined && (item === 0 || categorizedPersons.get(contacts[item - 1]._id) !== category)}
              <!--Category for first item-->
              {#if item > 0}<div class="menu-separator" />{/if}
              <div class="menu-group__header flex-row-center category-box">
                <span class="overflow-label">
                  <Label label={category.label} />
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
