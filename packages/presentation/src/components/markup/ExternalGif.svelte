<!--
// Copyright © 2026 Hardcore Engineering Inc.
// Copyright © 2026 Exaviz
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
  import { Label } from '@hcengineering/ui'
  import presentation from '../../plugin'
  import { gifSettings } from '../../gifSettings'

  // An external GIF (a GIPHY one) is hot-linked. Rendering an <img> with its URL makes the
  // reader's browser contact that host, so nothing is put in the DOM until the reader asks (or the
  // workspace admin has turned on automatic loading).
  export let src: string
  export let alt: string | undefined = undefined
  export let width: string | undefined = undefined
  export let height: string | undefined = undefined
  // Previews are one line tall: keep the placeholder compact there.
  export let compact: boolean = false

  // The URL the reader agreed to load. A different URL in the same view needs a new click.
  let loadedSrc: string | undefined
  // Click-to-load is the default. A workspace admin can turn on automatic loading in the GIF
  // settings, for workspaces whose privacy rules allow readers to contact GIPHY without asking.
  $: loaded = $gifSettings.autoLoadExternal || loadedSrc === src
</script>

{#if loaded}
  <!-- No referrer: the workspace address is not sent along with the request to the external host. -->
  <!-- referrerpolicy comes before src: Svelte sets attributes in source order, and the browser
       can start loading the image as soon as src is set. -->
  <img referrerpolicy="no-referrer" {src} {alt} {width} {height} />
{:else}
  <button
    type="button"
    class="externalGif"
    class:compact
    title={alt}
    on:click|stopPropagation={() => {
      loadedSrc = src
    }}
  >
    <span class="externalGif-provider"><Label label={presentation.string.ExternalGif} /></span>
    {#if alt !== undefined && alt !== ''}
      <span class="externalGif-title">{alt}</span>
    {/if}
    <span class="externalGif-load"><Label label={presentation.string.LoadGif} /></span>
  </button>
{/if}

<style lang="scss">
  .externalGif {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    max-width: 15rem;
    min-width: 6rem;
    min-height: 4rem;
    padding: 0.5rem 0.75rem;
    border: 1px dashed var(--theme-divider-color);
    border-radius: 0.5rem;
    background: var(--theme-button-default);
    color: var(--theme-caption-color);
    cursor: pointer;
    font: inherit;
    vertical-align: middle;

    &.compact {
      flex-direction: row;
      min-width: 0;
      min-height: 0;
      padding: 0 0.375rem;
    }
  }

  .externalGif-provider {
    font-weight: 600;
  }

  .externalGif-title {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .externalGif-load {
    text-decoration: underline;
  }

  .externalGif:focus-visible {
    outline: 2px solid var(--primary-button-outline);
    outline-offset: 2px;
  }
</style>
