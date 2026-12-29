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
  import contact, { Contact, Employee, Person, getName } from '@hcengineering/contact'
  import { Class, DocumentQuery, FindOptions, Ref } from '@hcengineering/core'
  import { IntlString, getEmbeddedLabel, translateCB } from '@hcengineering/platform'
  import presentation, { getClient, reduceCalls } from '@hcengineering/presentation'
  import ui, {
    ActionIcon,
    Button,
    ButtonKind,
    ButtonSize,
    Icon,
    IconSize,
    Label,
    LabelAndProps,
    dismissTriggerTooltip,
    getEventPositionElement,
    getFocusManager,
    registerFocus,
    showPopup,
    tooltip
  } from '@hcengineering/ui'
  import { themeStore } from '@hcengineering/theme'
  import view from '@hcengineering/view'
  import { openDoc } from '@hcengineering/view-resources'
  import { createEventDispatcher, onDestroy } from 'svelte'
  import { PersonLabelTooltip, getPersonByPersonRefStore } from '..'
  import { AssigneeCategory } from '../assignee'
  import AssigneePopup from './AssigneePopup.svelte'
  import EmployeePresenter from './EmployeePresenter.svelte'
  import UserInfo from './UserInfo.svelte'
  import IconPerson from './icons/Person.svelte'
  import { getPersonLabelTooltip } from './person/labelTooltip'

  export let _class: Ref<Class<Employee>> = contact.mixin.Employee
  export let excluded: Ref<Contact>[] | undefined = undefined
  export let options: FindOptions<Employee> | undefined = undefined
  export let docQuery: DocumentQuery<Employee> | undefined = {
    active: true
  }
  export let label: IntlString
  export let placeholder: IntlString = presentation.string.Search
  export let value: Ref<Person> | null | undefined
  export let categories: AssigneeCategory[] | undefined = undefined
  export let allowDeselect = true
  export let titleDeselect: IntlString | undefined = undefined
  export let readonly = false
  export let kind: ButtonKind = 'no-border'
  export let size: ButtonSize = 'small'
  export let avatarSize: IconSize = kind === 'regular' ? 'small' : 'card'
  export let justify: 'left' | 'center' = 'center'
  export let width: string | undefined = undefined
  export let height: string | undefined = undefined
  export let shrink: number = 0
  export let focusIndex = -1
  export let showTooltip: LabelAndProps | PersonLabelTooltip | undefined = undefined
  export let showNavigate = true
  export let shouldShowName: boolean = true
  export let id: string | undefined = undefined
  export let short: boolean = false
  export let showStatus = false
  export let controlled = false
  export let identity: unknown = undefined
  export let canChange: ((assignee: Ref<Person> | null) => boolean) | undefined = undefined

  const icon = IconPerson

  const dispatch = createEventDispatcher<{ change: Ref<Person> | null }>()

  let selected: Person | undefined
  let container: HTMLElement
  let avatarTrigger: HTMLButtonElement
  let fieldName = ''
  $: translateCB(label, {}, $themeStore.language, (text) => {
    fieldName = text
  })
  $: tooltipLabels = showTooltip as PersonLabelTooltip | undefined
  let emptyName = ''
  $: translateCB(tooltipLabels?.placeholderLabel ?? ui.string.NotSelected, {}, $themeStore.language, (text) => {
    emptyName = text
  })

  const { idx, focusManager } = registerFocus(shouldShowName ? -1 : focusIndex, {
    focus: () => {
      if (avatarTrigger === undefined || readonly) return false
      avatarTrigger.focus()
      return true
    },
    isFocus: () => document.activeElement === avatarTrigger
  })
  $: focusManager?.updateFocus(idx, focusIndex)

  const client = getClient()

  $: personByRefStore = getPersonByPersonRefStore(value != null ? [value] : [])

  const updateSelected = reduceCalls(async function (
    value: Ref<Person> | null | undefined,
    personByRefStore: Map<Ref<Person>, Readonly<Person>>
  ) {
    selected = value ? (personByRefStore.get(value) ?? undefined) : undefined
  })

  $: void updateSelected(value, $personByRefStore)

  $: selectedName =
    selected !== undefined ? getName(client.getHierarchy(), selected) : value == null ? emptyName : undefined
  $: triggerLabel = selectedName !== undefined ? `${fieldName}: ${selectedName}` : fieldName

  const mgr = getFocusManager()
  let popup: ReturnType<typeof showPopup> | undefined
  let destroyed = false
  onDestroy(() => {
    destroyed = true
    popup?.close()
  })

  function _click(ev: MouseEvent): void {
    if (!readonly) {
      ev.preventDefault()
      ev.stopPropagation()

      const trigger = ev.currentTarget instanceof HTMLButtonElement ? ev.currentTarget : undefined
      const openedIdentity = identity
      const anchor = container
      const initialRect = anchor.getBoundingClientRect()
      if (trigger !== undefined) dismissTriggerTooltip(trigger)
      popup = showPopup(
        AssigneePopup,
        {
          _class,
          options,
          docQuery,
          categories,
          ignoreUsers: excluded ?? [],
          icon,
          selected: value,
          placeholder,
          allowDeselect,
          titleDeselect
        },
        !$$slots.content
          ? { getBoundingClientRect: () => (anchor.isConnected ? anchor.getBoundingClientRect() : initialRect) }
          : getEventPositionElement(ev),
        (result) => {
          popup = undefined
          if (destroyed || identity !== openedIdentity) return
          if (!readonly && result !== undefined) {
            const next = result === null ? null : (result._id as Ref<Person>)
            if ((next !== null || allowDeselect) && next !== value && (canChange?.(next) ?? true)) {
              if (!controlled) {
                value = next
                if (next === null) selected = undefined
              }
              dispatch('change', next)
            }
          }
          if (trigger?.isConnected === true) {
            trigger.focus()
          } else if (result !== undefined) {
            mgr?.setFocusPos(focusIndex)
          }
        }
      )
    }
  }

  // The read-only avatar is not a disabled button, because that would not show its tooltip.
  function avatarClick(ev: MouseEvent): void {
    if (readonly) ev.stopPropagation()
    else _click(ev)
  }

  $: hideIcon = size === 'x-large' || (size === 'large' && kind !== 'link')
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  {id}
  bind:this={container}
  class="min-w-0"
  class:w-full={width === '100%'}
  class:h-full={height === '100%'}
  style:flex-shrink={shrink}
>
  {#if $$slots.content}
    <div
      class="w-full h-full flex-streatch"
      on:click={_click}
      use:tooltip={selected !== undefined
        ? { label: getEmbeddedLabel(getName(client.getHierarchy(), selected)) }
        : undefined}
    >
      <slot name="content" />
    </div>
  {:else if !shouldShowName}
    <button
      type="button"
      class="avatar-trigger"
      class:w-full={width === '100%'}
      class:h-full={height === '100%'}
      class:cursor-default={readonly}
      bind:this={avatarTrigger}
      aria-label={triggerLabel}
      aria-haspopup="dialog"
      aria-disabled={readonly}
      tabindex={readonly ? -1 : 0}
      use:tooltip={getPersonLabelTooltip(client, tooltipLabels, selected)}
      on:focus={() => focusManager?.setFocus(idx)}
      on:click={avatarClick}
    >
      <EmployeePresenter
        value={selected}
        {avatarSize}
        showPopup={false}
        disabled
        shouldShowName={false}
        shouldShowPlaceholder
        {showStatus}
      />
    </button>
  {:else}
    <Button
      {focusIndex}
      disabled={readonly}
      width={width ?? 'min-content'}
      {size}
      {kind}
      {justify}
      {showTooltip}
      on:click={_click}
    >
      <span
        slot="content"
        class="overflow-label flex-grow h-full flex-center"
        class:flex-between={showNavigate && selected}
        class:dark-color={value == null}
      >
        <div
          class="disabled"
          style:width={showNavigate && selected
            ? `calc(${width ?? 'min-content'} - 1.5rem)`
            : `${width ?? 'min-content'}`}
          use:tooltip={selected !== undefined
            ? { label: getEmbeddedLabel(getName(client.getHierarchy(), selected)) }
            : undefined}
        >
          {#if selected}
            {#if hideIcon || selected}
              <UserInfo value={selected} size={avatarSize} {icon} {short} on:accent-color />
            {:else}
              {getName(client.getHierarchy(), selected)}
            {/if}
          {:else}
            <div class="flex-presenter not-selected" class:cursor-default={readonly}>
              {#if icon}
                <div class="icon w-4 flex-no-shrink" class:small-gap={size === 'inline' || size === 'small'}>
                  <Icon {icon} size="small" />
                </div>
              {/if}
              <div class="label no-underline">
                <Label {label} />
              </div>
            </div>
          {/if}
        </div>
        {#if selected && showNavigate}
          <ActionIcon
            icon={view.icon.Open}
            size="small"
            action={() => {
              if (selected) {
                openDoc(client.getHierarchy(), selected)
              }
            }}
          />
        {/if}
      </span>
    </Button>
  {/if}
</div>

<style lang="scss">
  .avatar-trigger {
    // Inherited text metrics keep the avatar where it was before it became a button.
    position: relative;
    display: block;
    padding: 0;
    font: inherit;
    line-height: inherit;
    text-align: inherit;
    color: inherit;
    border: none;
    border-radius: 0.25rem;

    // The pointer target is larger than the avatar without moving the surrounding layout.
    &::after {
      content: '';
      position: absolute;
      top: 50%;
      left: 50%;
      width: max(100%, 24px);
      height: max(100%, 24px);
      transform: translate(-50%, -50%);

      @media (max-width: 767px) {
        height: 44px;
      }
    }

    &:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: -2px;
    }
  }
</style>
