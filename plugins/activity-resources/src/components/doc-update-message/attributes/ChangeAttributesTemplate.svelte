<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
  import { Icon, IconEdit, Component } from '@hcengineering/ui'
  import { ObjectPresenter } from '@hcengineering/view-resources'
  import { getClient } from '@hcengineering/presentation'
  import { Doc, Ref, Space } from '@hcengineering/core'
  import { AttributeModel } from '@hcengineering/view'
  import { deepEqual } from 'fast-equals'
  import { DocAttributeUpdates, DocUpdateMessageViewlet } from '@hcengineering/activity'

  import { getAttributeValues, isUnresolvedObjectRef } from '../../../activityMessagesUtils'

  type Values = DocAttributeUpdates['set' | 'added' | 'removed']
  export let viewlet: DocUpdateMessageViewlet | undefined
  export let attributeModel: AttributeModel
  export let values: Values
  export let preview = false
  export let space: Ref<Space> | undefined = undefined

  const client = getClient()

  interface ResolvedValues {
    source: Values
    model: AttributeModel
    values: Values | Doc[]
  }

  let resolved: ResolvedValues | undefined

  $: void resolveValues(values, attributeModel)

  function sameAttribute(left: AttributeModel, right: AttributeModel): boolean {
    return left.key === right.key && left._class === right._class && left.presenter === right.presenter
  }

  async function resolveValues(requested: Values, model: AttributeModel): Promise<void> {
    const result = await getAttributeValues(client, requested, model._class)
    if (!deepEqual(requested, values) || !sameAttribute(model, attributeModel)) return
    resolved = { source: requested, model, values: result }
  }

  // A live activity row can switch to another attribute before its values have resolved.
  $: attributeValues =
    resolved !== undefined && deepEqual(resolved.source, values) && sameAttribute(resolved.model, attributeModel)
      ? resolved.values
      : []
  $: unresolved = isUnresolvedObjectRef(client, attributeModel, attributeValues)

  $: attrViewletConfig = viewlet?.config?.[attributeModel.key]
  $: attributeIcon = attrViewletConfig?.icon ?? attributeModel.icon ?? IconEdit
  $: _space = space ?? (typeof attributeValues[0] === 'object' ? attributeValues[0]?.space : undefined)
</script>

<div class="content overflow-label" class:preview>
  <span class="mr-1">
    {#if attrViewletConfig?.iconPresenter}
      <Component
        is={attrViewletConfig?.iconPresenter}
        props={{ value: attributeValues[0], space: _space, size: 'small' }}
      />
    {:else}
      <Icon icon={attributeIcon} size="small" />
    {/if}
  </span>

  <slot name="text" {unresolved} />

  {#if !unresolved}
    {#each attributeValues as value}
      <span class="strong overflow-label">
        {#if value !== null && typeof value === 'object'}
          <ObjectPresenter {value} shouldShowAvatar={false} accent />
        {:else}
          <svelte:component
            this={attributeModel.presenter}
            {value}
            shouldShowAvatar={false}
            accent
            kind="list-header"
          />
        {/if}
      </span>
    {/each}
  {/if}
</div>

<style lang="scss">
  .content {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.25rem;
    color: var(--global-primary-TextColor);

    &.preview {
      flex-wrap: nowrap;
    }
  }

  :global(.activityMessage) .content {
    white-space: normal;
    word-break: normal;
    overflow-wrap: anywhere;

    &.preview {
      flex-wrap: wrap;
    }

    > .overflow-label {
      white-space: inherit;
      word-break: inherit;
    }
  }
</style>
