<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2022, 2023, 2024 Hardcore Engineering Inc.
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
  import { showPopup, resizeObserver, deviceOptionsStore as deviceInfo, PopupResult } from '@hcengineering/ui'
  import { Ref, Class, Doc, Space } from '@hcengineering/core'
  import { onDestroy, onMount } from 'svelte'
  import MentionPopup from './MentionPopup.svelte'
  import DummyPopup from './DummyPopup.svelte'
  import { getSuggestionStyle } from './suggestion-placement'

  export let docClass: Ref<Class<Doc>> | undefined = undefined
  export let objectSpace: Ref<Space> | undefined = undefined
  export let query: string = ''
  export let multipleMentions: boolean = false
  export let clientRect: () => ClientRect
  export let command: (props: any) => void
  export let close: () => void

  let popup: HTMLDivElement
  let dummyPopup: PopupResult

  onMount(() => {
    dummyPopup = showPopup(
      DummyPopup,
      {},
      undefined,
      () => {
        close()
        command(null)
      },
      () => {},
      { overlay: false, category: '' }
    )
  })

  onDestroy(() => {
    dummyPopup.close()
  })

  function dispatchItem(item: { id: string, label: string, objectclass: string }): void {
    if (item == null) {
      close()
    } else {
      command(item)
    }
  }

  let searchPopup: MentionPopup

  export function onKeyDown(ev: KeyboardEvent): boolean {
    return searchPopup?.onKeyDown(ev)
  }

  export function done(): void {}

  function updateStyle(): void {
    const rect = clientRect?.()
    if (popup == null || rect == null) return
    style = getSuggestionStyle(rect, $deviceInfo.docWidth, $deviceInfo.docHeight, wPopup, 480)
  }

  let style = 'visibility: hidden'
  $: if (popup != null) {
    updateStyle()
  }

  let wPopup: number = 0
</script>

<svelte:window
  on:resize={() => {
    updateStyle()
  }}
/>
<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="overlay"
  on:click={() => {
    close()
  }}
/>
<div
  bind:this={popup}
  class="completion"
  {style}
  use:resizeObserver={(element) => {
    wPopup = element.clientWidth
    updateStyle()
  }}
>
  <MentionPopup
    bind:this={searchPopup}
    {docClass}
    {objectSpace}
    {query}
    {multipleMentions}
    on:close={(evt) => {
      dispatchItem(evt.detail)
    }}
  />
</div>

<style lang="scss">
  .overlay {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    right: 0;
    z-index: 1999;
  }

  .completion {
    position: absolute;
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: var(--suggestion-safe-width, none);
    min-height: 0;
    z-index: 10001;

    @media screen and (max-width: 480px) {
      position: fixed;
      left: var(--spacing-1);
      width: calc(100vw - var(--spacing-1) * 2);
      max-height: calc(100svh - 2rem);
    }
  }
</style>
