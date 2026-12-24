<!--
// Copyright © 2026 Hardcore Engineering Inc.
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
  import { createEventDispatcher, onMount } from 'svelte'

  export let is: string
  export let props: Record<string, unknown> = {}

  const dispatch = createEventDispatcher<{ close: { emoji: string } }>()
  let root: HTMLDivElement

  // Tests simulate the child component closing by firing a DOM "mockclose" event with a detail.
  onMount(() => {
    root.addEventListener('mockclose', (evt) => {
      dispatch('close', (evt as CustomEvent).detail)
    })
  })
</script>

<div class="componentMock" bind:this={root} data-is={is} data-embedded={String(props.embedded)} />
