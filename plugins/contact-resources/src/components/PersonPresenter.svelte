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
  import { Person } from '@hcengineering/contact'
  import { IntlString } from '@hcengineering/platform'
  import type { LabelAndProps, IconSize } from '@hcengineering/ui'
  import { getPersonByPersonRefStore, PersonLabelTooltip } from '..'
  import PersonContent from './PersonContent.svelte'
  import { getPersonLabelTooltip } from './person/labelTooltip'
  import { getClient } from '@hcengineering/presentation'
  import { Ref } from '@hcengineering/core'
  import ui from '@hcengineering/ui'
  import { ObjectPresenterType } from '@hcengineering/view'

  export let value: Ref<Person> | Person | null | undefined
  export let inline = false
  export let enlargedText = false
  export let disabled = false
  export let shouldShowAvatar = true
  export let shouldShowName = true
  export let shouldShowPlaceholder = false
  export let noUnderline = false
  export let defaultName: IntlString | undefined = ui.string.NotSelected
  export let statusLabel: IntlString | undefined = undefined
  export let tooltipLabels: PersonLabelTooltip | undefined = undefined
  export let customTooltip: LabelAndProps | undefined = undefined
  export let avatarSize: IconSize = 'x-small'
  export let onEdit: ((event: MouseEvent) => void) | undefined = undefined
  // export let element: HTMLElement | undefined = undefined
  export let colorInherit: boolean = false
  export let accent: boolean = false
  export let maxWidth = ''
  export let compact = false
  export let type: ObjectPresenterType = 'link'
  export let showStatus: boolean = false
  export let overflowLabel = true
  export let inlineBlock = false
  export let shrink: boolean = false

  const client = getClient()

  $: personByRefStore = typeof value === 'string' ? getPersonByPersonRefStore([value]) : undefined
  $: personValue = typeof value === 'string' ? $personByRefStore?.get(value) : value
</script>

{#if value || shouldShowPlaceholder}
  <PersonContent
    showTooltip={customTooltip ?? getPersonLabelTooltip(client, tooltipLabels, personValue)}
    value={personValue}
    {inline}
    {onEdit}
    {avatarSize}
    {defaultName}
    {disabled}
    {shouldShowAvatar}
    {shouldShowName}
    {shouldShowPlaceholder}
    {noUnderline}
    {enlargedText}
    {statusLabel}
    {colorInherit}
    {accent}
    {maxWidth}
    {compact}
    {type}
    {showStatus}
    {overflowLabel}
    {inlineBlock}
    {shrink}
    on:accent-color
  />
{/if}
