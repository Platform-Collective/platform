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
  import contact, { Employee, Person } from '@hcengineering/contact'
  import { AssigneeBox, AssigneePopup, employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import { AssigneeCategory } from '@hcengineering/contact-resources/src/assignee'
  import { Doc, DocumentQuery, notEmpty, Ref, Space } from '@hcengineering/core'
  import { getClient, getDocRules } from '@hcengineering/presentation'
  import { Component, Issue, TrackerEvents } from '@hcengineering/tracker'
  import { ButtonKind, ButtonSize, IconSize, Label, TooltipAlignment } from '@hcengineering/ui'
  import { Analytics } from '@hcengineering/analytics'
  import { createEventDispatcher, onMount } from 'svelte'

  import { hasIssueAssignee } from '../../issue-field-requirements'
  import tracker from '../../plugin'
  import { getPreviousAssignees } from '../../utils'

  type AssigneeObject = (Doc | any) & Pick<Issue, 'space' | 'component' | 'assignee' | 'identifier'>

  export let object: AssigneeObject | AssigneeObject[] | undefined = undefined
  export let value: AssigneeObject | AssigneeObject[] | undefined = undefined
  export let kind: ButtonKind = 'link'
  export let size: ButtonSize = 'large'
  export let avatarSize: IconSize = 'card'
  export let tooltipAlignment: TooltipAlignment | undefined = undefined
  export let width: string = 'min-content'
  export let focusIndex: number | undefined = undefined
  export let short: boolean = false
  export let shouldShowName = true
  export let shrink: number = 0
  export let isAction: boolean = false
  export const dismissOnBack = true
  export const restoreFocusOnClose = true
  export let readonly: boolean = false
  export let required = false
  export let showStatus = true

  $: _object =
    (typeof object !== 'string' ? object : undefined) ?? (typeof value !== 'string' ? value : undefined) ?? []

  $: docs = Array.isArray(_object) ? _object : [_object]
  $: cdocs = docs.filter((d) => '_class' in d) as Doc[]
  $: identity =
    cdocs.length > 0 && cdocs.length === docs.length
      ? JSON.stringify(cdocs.map((doc) => [doc._class, doc._id]).sort())
      : _object

  let actionIdentity: unknown
  onMount(() => {
    actionIdentity = identity
  })

  const client = getClient()
  const dispatch = createEventDispatcher<{ change: Ref<Person> | null, close: void }>()
  let progress = false

  function canChangeAssignee(newAssignee: Ref<Person> | null): boolean {
    if (readonly || progress) return false
    const rules = getDocRules<Employee>(cdocs, 'assignee')
    return rules !== undefined && !rules.disableEdit && (newAssignee !== null || !rules.disableUnset)
  }

  async function handleAssigneeChanged(newAssignee: Ref<Person> | null): Promise<void> {
    const target = _object
    if (!Array.isArray(target) && target.assignee === newAssignee) return

    progress = true
    try {
      const ops = client.apply()
      for (const doc of Array.isArray(target) ? [...target] : [target]) {
        if ('_class' in doc) {
          Analytics.handleEvent(TrackerEvents.IssueSetAssignee, { issue: doc.identifier ?? doc._id })
          await ops.update(doc, { assignee: newAssignee })
        }
      }
      const { result } = await ops.commit()
      if (!result) return
    } catch (error) {
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
      return
    } finally {
      progress = false
    }

    dispatch('change', newAssignee)
    if (isAction) dispatch('close')
  }

  let categories: AssigneeCategory[] = []

  function getCategories(object: AssigneeObject | AssigneeObject[]): void {
    categories = []
    if (cdocs.length > 0) {
      categories.push({
        label: tracker.string.PreviousAssigned,
        func: async () => {
          const r: Ref<Person>[] = []
          for (const d of cdocs) {
            r.push(...(await getPreviousAssignees(d._id as Ref<Issue>)))
          }
          return r
        }
      })
    }
    categories.push({
      label: tracker.string.ComponentLead,
      func: async () => {
        const components = Array.from(docs.map((it) => it.component).filter((it) => it)) as Ref<Component>[]
        if (components.length === 0) {
          return []
        }
        const component = await client.findAll(tracker.class.Component, { _id: { $in: components } })
        return component.map((it) => it.lead).filter((it) => it) as Ref<Person>[]
      }
    })
    categories.push({
      label: tracker.string.Members,
      func: async () => {
        const spaces = Array.from(docs.map((it) => it.space).filter((it) => it)) as Ref<Space>[]
        if (spaces.length === 0) {
          return []
        }
        const projects = await client.findAll(tracker.class.Project, {
          _id: !Array.isArray(object) ? object.space : { $in: Array.from(object.map((it) => it.space)) }
        })
        if (projects === undefined) {
          return []
        }

        const allMembers = projects.map((p) => p.members).flat()
        const allPersonsSet = new Set(allMembers.map((p) => $employeeRefByAccountUuidStore.get(p)).filter(notEmpty))

        return Array.from(allPersonsSet)
      }
    })
  }

  $: getCategories(_object)

  $: sel =
    (!Array.isArray(_object)
      ? _object.assignee
      : (_object.reduce((v, it) => (v != null && v === it.assignee ? it.assignee : null), _object[0]?.assignee) ??
        undefined)) ?? undefined

  let query: DocumentQuery<Employee>
  $: rulesQuery = getDocRules<Employee>(cdocs, 'assignee')
  $: query =
    rulesQuery === undefined
      ? { _id: 'none' as Ref<Employee>, active: true }
      : { ...rulesQuery.fieldQuery, active: true }
</script>

{#if _object}
  {#if isAction}
    <AssigneePopup
      docQuery={query}
      {categories}
      icon={contact.icon.Person}
      selected={sel}
      allowDeselect={rulesQuery?.disableUnset !== true}
      titleDeselect={undefined}
      loading={progress}
      on:dismiss={() => dispatch('close')}
      on:close={({ detail }) => {
        if (detail === undefined || actionIdentity !== identity) {
          dispatch('close')
          return
        }
        const next = detail?._id ?? null
        if (canChangeAssignee(next)) void handleAssigneeChanged(next)
      }}
    />
  {:else}
    {#if required && !hasIssueAssignee(sel)}
      <span class="required-asterisk" data-id="missing-assignee">
        <span aria-hidden="true">*</span>
        <span class="sr-only"><Label label={tracker.string.AssigneeRequired} /></span>
      </span>
    {/if}
    <AssigneeBox
      controlled
      {identity}
      canChange={canChangeAssignee}
      docQuery={query}
      {focusIndex}
      label={tracker.string.Assignee}
      placeholder={tracker.string.Assignee}
      value={sel}
      {categories}
      titleDeselect={tracker.string.Unassigned}
      {size}
      {kind}
      {avatarSize}
      {width}
      {short}
      {shrink}
      readonly={readonly || rulesQuery === undefined || rulesQuery.disableEdit || progress}
      allowDeselect={rulesQuery?.disableUnset !== true}
      {shouldShowName}
      {showStatus}
      showNavigate={false}
      justify="left"
      showTooltip={{
        label: tracker.string.AssignTo,
        personLabel: tracker.string.AssignedTo,
        placeholderLabel: tracker.string.Unassigned,
        direction: tooltipAlignment
      }}
      on:change={({ detail }) => {
        void handleAssigneeChanged(detail)
      }}
    />
  {/if}
{/if}

<style lang="scss">
  .required-asterisk {
    align-self: center;
    color: var(--theme-error-color, #eb5757);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
