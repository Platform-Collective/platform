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
  import { getActions, invokeAction, normalizeActionContext } from '../actions'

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

  interface ResolvedMenuAction {
    id: Ref<ViewAction>
    context: ViewContext
    action: Action
  }

  function appliesToMenuTarget(menu: ActionMenu): boolean {
    const target = menu.target
    if (target === undefined) return true
    const objects = Array.isArray(object) ? object : [object]
    return objects.every((item) => getClient().getHierarchy().isDerived(item._class, target))
  }

  function submenuActions(resolved: ResolvedMenuAction[]): Action[] {
    const submenus = new Map<IntlString, { menu: ActionMenu; entries: ResolvedMenuAction[] }>()
    for (const entry of resolved) {
      const menu = entry.context.menu
      if (menu !== undefined) {
        const submenu = submenus.get(menu.label)
        if (submenu === undefined) {
          submenus.set(menu.label, { menu, entries: [entry] })
        } else {
          submenu.entries.push(entry)
        }
      }
    }
    return [...submenus.values()]
      .sort((a, b) => a.menu.order - b.menu.order)
      .map(({ menu, entries }) => {
        if (entries.length === 1) return entries[0].action
        const host = entries.find((entry) => entry.id === menu.componentAction)
        const actions = entries.filter((entry) => entry !== host).map((entry) => entry.action)
        return {
          label: menu.label,
          icon: menu.icon,
          group: 'submenu',
          action: async (): Promise<void> => {},
          component: host !== undefined && menu.component !== undefined ? menu.component : Menu,
          props: { ...(host?.action.props ?? {}), actions }
        }
      })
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
    const resolved: ResolvedMenuAction[] = filtered.map((a) => ({
      id: a._id,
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
        props: { ...a.actionProps, value: a.input === 'focus' ? normalizeActionContext(object) : object }
      }
    }))

    const grouped = resolved.filter(({ context }) => context.menu !== undefined && appliesToMenuTarget(context.menu))
    const groupSizes = new Map<IntlString, number>()
    for (const { context } of grouped) {
      const label = context.menu?.label
      if (label !== undefined) groupSizes.set(label, (groupSizes.get(label) ?? 0) + 1)
    }
    const isSingleton = (context: ViewContext): boolean =>
      context.menu !== undefined && groupSizes.get(context.menu.label) === 1
    resActions = [
      ...resolved
        .filter(
          ({ context }) => context.menu === undefined || !appliesToMenuTarget(context.menu) || isSingleton(context)
        )
        .map(({ action }) => action),
      ...submenuActions(grouped.filter(({ context }) => !isSingleton(context))),
      ...actions
    ].sort((a, b) => (order as any)[a.group ?? 'other'] - (order as any)[b.group ?? 'other'])
    if (resActions.length > 0) {
      loaded = true
    }
  }

  void getActions(getClient(), object, baseMenuClass, mode).then(setActions)
</script>

{#if loaded}
  <Menu actions={resActions} on:close on:update on:changeContent />
{/if}
