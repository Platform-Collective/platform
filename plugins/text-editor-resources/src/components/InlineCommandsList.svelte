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
  import {
    showPopup,
    resizeObserver,
    deviceOptionsStore as deviceInfo,
    PopupResult,
    SelectPopup
  } from '@hcengineering/ui'
  import { onDestroy, onMount } from 'svelte'
  import DummyPopup from './DummyPopup.svelte'
  import { getSuggestionStyle } from './suggestion-placement'

  export let items: any[]
  export let clientRect: () => ClientRect
  export let command: (props: any) => void
  export let close: () => void
  export let query: string = ''

  let popup: HTMLDivElement
  let dummyPopup: PopupResult
  let menuPopup: SelectPopup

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

  export function onKeyDown(ev: KeyboardEvent): boolean {
    return menuPopup?.onKeydown(ev)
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

  function handleSelected(id: any): void {
    command({ id })
  }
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
  class="inline-commands"
  {style}
  use:resizeObserver={(element) => {
    wPopup = element.clientWidth
    updateStyle()
  }}
>
  <SelectPopup bind:this={menuPopup} search={query} value={items} onSelect={handleSelected} />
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

  .inline-commands {
    position: absolute;
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: var(--suggestion-safe-width, none);
    min-height: 0;
    z-index: 10001;

    > :global(.selectPopup) {
      min-width: min(12.5rem, var(--suggestion-safe-width, 12.5rem));
    }
  }
</style>
