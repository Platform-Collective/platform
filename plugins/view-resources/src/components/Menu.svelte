<!--
// Copyright © 2020 Anticrm Platform Contributors.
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
  import { Class, Doc, Ref } from '@hcengineering/core'
  import { Asset, IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { Action, Menu } from '@hcengineering/ui'
  import { ActionGroup, Action as ViewAction, ActionMenu, ViewContext, ViewContextType } from '@hcengineering/view'
  import { getActions, invokeAction } from '../actions'

  export let object: Doc | Doc[]
  export let baseMenuClass: Ref<Class<Doc>> | undefined = undefined
  export let actions: Action[] = []
  export let excludedActions: string[] = []
  export let includedActions: string[] = []
  export let mode: ViewContextType | undefined = undefined
  export let overrides = new Map<Ref<ViewAction>, (object: Doc | Doc[], ev?: Event) => void>()

  let resActions = actions

  let loaded = false

  // The submenus follow the edit group: actions that stay on the top level keep their place.
  const order: Record<ActionGroup | 'primary' | 'submenu', number> = {
    primary: 0,
    create: 1,
    edit: 2,
    submenu: 3,
    copy: 4,
    associate: 5,
    tools: 6,
    other: 7,
    remove: 8
  }

  /** One row per submenu for the actions that name it, in the order of the submenus. */
  function submenuActions(resolved: Array<{ context: ViewContext, action: Action }>): Action[] {
    const submenus = new Map<IntlString, { menu: ActionMenu, entries: Action[] }>()
    for (const { context, action } of resolved) {
      const menu = context.menu
      if (menu !== undefined) {
        const submenu = submenus.get(menu.label)
        if (submenu === undefined) {
          submenus.set(menu.label, { menu, entries: [action] })
        } else {
          submenu.entries.push(action)
        }
      }
    }
    return [...submenus.values()]
      .sort((a, b) => a.menu.order - b.menu.order)
      .map(({ menu, entries }) => ({
        label: menu.label,
        icon: menu.icon,
        group: 'submenu',
        // The menu opens `component` itself on hover, on click and with the right arrow.
        action: async (): Promise<void> => {
          /* It never calls `action`. */
        },
        component: Menu,
        props: { actions: entries }
      }))
  }

  function setActions(result: ViewAction[]): void {
    const filtered = result.filter((a) => {
      if (excludedActions.includes(a._id)) {
        return false
      }
      if (includedActions.length > 0 && !includedActions.includes(a._id)) {
        return false
      }
      if (a.override && a.override.filter((o) => excludedActions.includes(o)).length > 0) {
        return false
      }
      return true
    })
    filtered.sort((a, b) => (a.context.menuOrder ?? Infinity) - (b.context.menuOrder ?? Infinity))
    const resolved: Array<{ context: ViewContext, action: Action }> = filtered.map((a) => ({
      context: a.context,
      action: {
        label: a.label,
        icon: a.icon as Asset,
        inline: a.inline,
        group: a.context.menuOrder !== undefined ? 'primary' : (a.context.group ?? 'other'),
        action: async (_: any, evt: Event) => {
          if (overrides?.has(a._id)) {
            overrides.get(a._id)?.(object, evt)
            return
          }
          invokeAction(object, evt, a)
        },
        component: a.actionPopup,
        props: { ...a.actionProps, value: object }
      }
    }))

    resActions = [
      ...resolved.filter(({ context }) => context.menu === undefined).map(({ action }) => action),
      ...submenuActions(resolved),
      ...actions
    ].sort((a, b) => (order as any)[a.group ?? 'other'] - (order as any)[b.group ?? 'other'])
    if (resActions.length > 0) {
      loaded = true
    }
  }

  void getActions(getClient(), object, baseMenuClass, mode).then(setActions)
</script>

{#if loaded}
  <Menu actions={resActions} on:close on:changeContent />
{/if}
