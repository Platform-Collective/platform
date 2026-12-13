<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import { cardId, MasterTag } from '@hcengineering/card'
  import { Class, Doc, Ref, Space } from '@hcengineering/core'
  import { IntlString } from '@hcengineering/platform'
  import { createQuery, IconWithEmoji } from '@hcengineering/presentation'
  import { location } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { SpecialView } from '@hcengineering/workbench-resources'
  import { onDestroy } from 'svelte'
  import { cardPanelHistory, getCardListLocation, getPanelLocation } from '../card-panel-history'
  import card from '../plugin'

  let _class: Ref<Class<Doc>> | undefined
  let space: Ref<Space> | undefined

  const unsubscribe = location.subscribe((loc) => {
    const list = getCardListLocation(loc.path)
    space = list.space as Ref<Space> | undefined
    const panel = getPanelLocation(loc.fragment, card.component.EditCard)
    const isCardLink = loc.path[2] === cardId && loc.path[3] !== undefined && loc.path[4] === undefined
    if (panel !== undefined || !isCardLink) {
      cardPanelHistory.update(panel?.fragment)
    }
    _class = list._class as Ref<Class<Doc>> | undefined
  })

  onDestroy(() => {
    unsubscribe()
    cardPanelHistory.update(undefined)
  })

  let allClasses: MasterTag[] = []

  const query = createQuery()
  query.query(card.class.MasterTag, {}, (res) => {
    allClasses = res.filter((it) => it.removed !== true)
  })

  $: clazz = allClasses.find((it) => it._id === _class) ?? allClasses.find((it) => it._id === card.class.Card)

  $: label = getLabel(clazz)

  function getLabel(clazz: MasterTag | undefined): IntlString | undefined {
    return clazz?.label
  }
</script>

{#if clazz !== undefined && label !== undefined}
  <SpecialView
    _class={clazz._id}
    baseQuery={space !== undefined ? { space } : {}}
    {space}
    {label}
    icon={clazz.icon === view.ids.IconWithEmoji ? IconWithEmoji : clazz.icon}
    iconProps={clazz.icon === view.ids.IconWithEmoji ? { icon: clazz.color } : {}}
  />
{/if}
