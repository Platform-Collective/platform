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
  import core, { Doc, Hierarchy, Ref, Space, TxRemoveDoc, type Tx } from '@hcengineering/core'
  import { getResource } from '@hcengineering/platform'
  import { addTxListener, contextStore, getClient, reduceCalls } from '@hcengineering/presentation'
  import { AnyComponent, Component } from '@hcengineering/ui'
  import { Action, ViewContextType } from '@hcengineering/view'
  import { fly } from 'svelte/transition'
  import { getContextActionsSync, getSelection, normalizeActionContext } from '../actions'
  import { withCurrentSpace } from '../actionSpace'
  import { isButtonActivationKey, isInputTag } from '../keyboard'
  import { ListSelectionProvider, SelectionStore, focusStore, previewDocument, selectionStore } from '../selection'
  import { getObjectPreview, restrictionStore } from '../utils'

  export let currentSpace: Ref<Space> | undefined

  const client = getClient()

  addTxListener((txes: Tx[]) => {
    for (const tx of txes.filter((it) => it._class === core.class.TxRemoveDoc)) {
      const docId = (tx as TxRemoveDoc<Doc>).objectId
      const provider = ListSelectionProvider.Find(docId)
      if (provider !== undefined) {
        provider.selection.update((old) => {
          return old.filter((it) => it._id !== docId)
        })
      }
    }
  })

  let lastKey: KeyboardEvent | undefined
  let sequences: Array<Action<Doc, Record<string, any>>> = []
  let delayedAction: (() => Promise<void>) | undefined
  let timer: any | undefined

  function getCurrentActions(
    context: {
      mode: ViewContextType
      application?: Ref<Doc>
    },
    focus: Doc | undefined | null,
    selection: SelectionStore
  ): Action[] {
    let docs: Doc | Doc[] = []
    if (selection.docs.find((it) => it._id === focus?._id) === undefined && focus != null) {
      docs = focus
    } else {
      docs = selection.docs
    }

    return getContextActionsSync(client, docs, context)
  }

  $: ctx = $contextStore.getLastContext()
  $: mode = $contextStore.getLastContext()?.mode
  $: application = $contextStore.getLastContext()?.application

  const isMac = /Macintosh/i.test(navigator.userAgent)

  function keyPrefix(key: KeyboardEvent): string {
    return (
      (key.altKey ? 'Alt + ' : '') +
      (key.shiftKey ? 'Shift + ' : '') +
      (key.metaKey ? 'Meta + ' : '') +
      (key.ctrlKey ? (isMac ? 'Ctrl + ' : 'Meta + ') : '')
    )
  }
  function m(s1: string, s2: string): boolean {
    return s1 === s2
  }

  function findKeySequence(pattern: string, key: KeyboardEvent): boolean {
    const lc = pattern.toLowerCase()
    const pfp = (keyPrefix(key) + key.key).toLowerCase()
    const pfp2 = (keyPrefix(key) + key.code).toLowerCase()
    return lc.startsWith(`${pfp}->`) || lc.startsWith(`${pfp2}->`)
  }

  function getSequences(
    key: KeyboardEvent,
    currentActions: Array<Action<Doc, Record<string, any>>>
  ): Array<Action<Doc, Record<string, any>>> {
    const res = currentActions.filter((p) => p.keyBinding?.find((p) => findKeySequence(p, key)))
    return res
  }

  function matchKeySequence(key: KeyboardEvent, pattern: string, lastKey: KeyboardEvent): boolean {
    const fp = (keyPrefix(key) + key.key).toLowerCase()
    const fp2 = (keyPrefix(key) + key.code).toLowerCase()
    const lc = pattern.toLowerCase()
    const pfp = (keyPrefix(lastKey) + lastKey.key).toLowerCase()
    const pfp2 = (keyPrefix(lastKey) + lastKey.code).toLowerCase()

    return m(`${pfp}->${fp}`, lc) || m(`${pfp2}->${fp}`, lc) || m(`${pfp}->${fp2}`, lc) || m(`${pfp2}->${fp2}`, lc)
  }

  function matchKey(key: KeyboardEvent, pattern: string): boolean {
    const fp = (keyPrefix(key) + key.key).toLowerCase()
    const fp2 = (keyPrefix(key) + key.code).toLowerCase()
    const lc = pattern.toLowerCase()
    return m(fp, lc) || m(fp2, lc)
  }

  let currentElement: EventTarget | null = null
  let currentActions: Action[] | undefined = undefined

  function clearActions(doc: any) {
    currentActions = undefined
  }

  $: selectionDocs = getSelection($focusStore, $selectionStore)

  $: clearActions({
    mode: mode as ViewContextType,
    application,
    focus: $focusStore.focus,
    selectionStore: $selectionStore,
    docs: selectionDocs
  })

  $: disableActions = $restrictionStore.disableActions

  let keyPress = 0

  function needsCheck(action: Action): boolean {
    return action.visibilityTester != null
  }

  function handleKeys(evt: KeyboardEvent): void {
    // A new key press cancels a shortcut that still waits for its check.
    if (!evt.repeat) keyPress++
    // For none we ignore all actions.
    if (disableActions || ctx?.mode === 'none') return
    const targetTagName = (evt.target as HTMLElement | null)?.tagName
    // Enter/Space on a focused button activate the button itself
    if (isButtonActivationKey(targetTagName, evt)) return

    let elm = evt.target as HTMLElement
    let isContentEditable = false

    const selection = window.getSelection()
    const haveRangeSelection = !(selection?.isCollapsed ?? true)

    while (true) {
      if (elm.isContentEditable) {
        isContentEditable = true
      }
      const prt = elm.parentElement
      if (prt === null) {
        break
      }
      elm = prt
    }

    if (currentElement !== evt.target) {
      currentElement = evt.target
      currentActions = undefined
    }

    if (currentActions === undefined) {
      if (isInputTag(targetTagName)) {
        // Retrieve actual list of actions for input context
        currentActions = getContextActionsSync(client, selectionDocs, { ...ctx, mode: 'input' })
      } else {
        currentActions = getCurrentActions(
          { mode: mode as ViewContextType, application },
          $focusStore.focus,
          $selectionStore
        )
      }
    }

    clearTimeout(timer)

    async function activateAction(a: Action, isCurrent: () => boolean = () => true): Promise<void> {
      const action = await getResource(a.action)
      if (action === undefined || !isCurrent()) return

      lastKey = undefined
      delayedAction = undefined
      Analytics.handleEvent(a._id)
      const actionProps: Record<string, any> = withCurrentSpace(
        {
          ...a.actionProps,
          ...(a.actionPopup !== undefined ? { actionPopup: a.actionPopup } : {})
        },
        currentSpace
      )
      await action(selectionDocs, evt, actionProps)
    }

    /** Runs the first action its visibility tester allows, unless the user has moved on in the meantime. */
    async function activateChecked(actions: Action[]): Promise<void> {
      if (evt.repeat) return
      const docs = getSelection($focusStore, $selectionStore)
      const press = keyPress
      const context = $contextStore.getLastContext()
      const activeElement = document.activeElement
      const isCurrent = (): boolean => {
        const current = getSelection($focusStore, $selectionStore)
        return (
          press === keyPress &&
          $restrictionStore.disableActions !== true &&
          $contextStore.getLastContext() === context &&
          document.activeElement === activeElement &&
          current.length === docs.length &&
          current.every((doc, i) => doc === docs[i])
        )
      }
      try {
        // The focused object can differ from the selection the action receives.
        const available = new Set(
          docs.length > 0
            ? getContextActionsSync(client, docs, {
                mode: isInputTag(targetTagName) ? 'input' : (mode as ViewContextType),
                application
              }).map((it) => it._id)
            : []
        )
        for (const a of actions) {
          if (a.visibilityTester != null) {
            if (!available.has(a._id)) continue
            const isAllowed = await getResource(a.visibilityTester)
            if (!(await isAllowed(normalizeActionContext(docs)))) continue
          }
          if (isCurrent()) await activateAction(a, isCurrent)
          return
        }
      } catch (err) {
        Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      }
    }

    function activate(actions: Action[]): void {
      if (needsCheck(actions[0])) {
        void activateChecked(actions)
      } else {
        void activateAction(actions[0])
      }
    }

    // 3 cases for keyBinding
    //  matches the sequence - immediately action
    //  start sequence - postpone other action
    //  matches the key - execute if there is no start sequence actions

    let postpone = false
    // Candidates in order, up to the first one that needs no check.
    const keyActions: Action[] = []

    const checkIsAllowedContentMode = (mode?: 'always' | 'noSelection'): boolean => {
      if (!isContentEditable) return true
      switch (mode) {
        case 'always':
          return true
        case 'noSelection':
          return !haveRangeSelection
      }
      return false
    }

    for (const a of currentActions) {
      if (a.keyBinding === undefined || a.keyBinding.length < 1) continue
      if (!checkIsAllowedContentMode(a.allowedForEditableContent)) continue
      const t = lastKey
      if (t !== undefined && a.keyBinding.some((it) => matchKeySequence(evt, it, t))) {
        evt.preventDefault()
        activate([a])
        return
      }
      if (!postpone && a.keyBinding.some((p) => findKeySequence(p, evt))) {
        postpone = true
        continue
      }
      if (keyActions.every(needsCheck) && a.keyBinding.some((it) => matchKey(evt, it))) {
        keyActions.push(a)
      }
    }

    if (delayedAction !== undefined) {
      delayedAction()
      delayedAction = undefined
    }

    if (keyActions.length > 0) {
      if (!postpone) {
        evt.preventDefault()
        activate(keyActions)
        return
      }

      delayedAction = async () => {
        activate(keyActions)
      }
    }

    lastKey = evt

    timer = setTimeout(() => {
      lastKey = undefined
      sequences = []
      if (delayedAction !== undefined) {
        void delayedAction()
      }
    }, 300)
  }

  let presenter: AnyComponent | undefined
  const updatePreviewPresenter = reduceCalls(async function (doc?: Doc): Promise<void> {
    const r = doc !== undefined ? await getObjectPreview(client, Hierarchy.mixinOrClass(doc)) : undefined
    presenter = r
  })

  $: void updatePreviewPresenter($previewDocument)
</script>

<svelte:window on:keydown={handleKeys} />

{#if $previewDocument !== undefined && presenter}
  <div class="antiPanel float" transition:fly|local>
    <Component is={presenter} props={{ object: $previewDocument }} />
  </div>
{/if}
