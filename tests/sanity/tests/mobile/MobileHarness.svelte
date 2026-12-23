<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { onMount } from 'svelte'
  import { deviceOptionsStore } from '@hcengineering/ui'
  import { observeViewport, viewportStore } from '@hcengineering/ui/src/viewport'
  import { ThemeOptions, themeStore } from '@hcengineering/theme'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import AdaptiveForm from '@hcengineering/ui/src/components/AdaptiveForm.svelte'
  import TextArea from '@hcengineering/ui/src/components/TextArea.svelte'
  import AdaptiveOverlay from '@hcengineering/ui/src/components/AdaptiveOverlay.svelte'
  import Popup from '@hcengineering/ui/src/components/Popup.svelte'
  import { openOverlay, overlayStore } from '@hcengineering/ui/src/overlay'
  import { closePopup, showPopup } from '@hcengineering/ui/src/popups'
  import { navigate } from '@hcengineering/ui/src/location'
  import OverlayHarnessPopup from './OverlayHarnessPopup.svelte'
  import ModernButton from '@hcengineering/ui/src/components/ModernButton.svelte'

  themeStore.set(new ThemeOptions(16, false, 'en', 'emoji-system'))

  let draft = ''
  const form = new URLSearchParams(window.location.search).has('form')
  const overlay = new URLSearchParams(window.location.search).has('overlay')
  let allowClose = true
  let busy = false
  let actions = 0
  let observing = true
  let dispose: () => void = () => {}
  $: deviceOptionsStore.update((state) => ({
    ...state,
    docWidth: $viewportStore.layoutWidth,
    docHeight: $viewportStore.layoutHeight
  }))

  onMount(() => {
    dispose = observeViewport(window)
    return () => dispose()
  })

  function stopObserving(): void {
    dispose()
    observing = false
  }

  function openSelection(): void {
    showPopup(OverlayHarnessPopup, {
      onReplace: () => {
        closePopup()
        openSelection()
      }
    })
  }
</script>

{#if overlay}
  <main aria-label="Background content">
    <h1>Issue</h1>
    <label>Background draft<textarea bind:value={draft} /></label>
    <button
      on:click={(event) => {
        void openOverlay('properties', event.currentTarget, async () => allowClose)
      }}>Open properties</button
    >
    <button
      on:click={(event) => {
        void openOverlay('navigator', event.currentTarget)
      }}>Open navigator</button
    >
  </main>
  {#if $overlayStore !== undefined}
    <AdaptiveOverlay
      label={getEmbeddedLabel($overlayStore === 'properties' ? 'Properties' : 'Navigator')}
      closeLabel={getEmbeddedLabel('Close overlay')}
    >
      <label>Overlay draft<textarea bind:value={draft} /></label>
      <label><input type="checkbox" bind:checked={allowClose} />Allow closing</label>
      <button on:click={openSelection}>Open selection</button>
      <button
        on:click={(event) => {
          void openOverlay('component-navigator', event.currentTarget)
        }}>Switch navigator</button
      >
      <button
        on:click={() => {
          navigate({ path: ['destination'] })
        }}>Go to destination</button
      >
      <button
        slot="footer"
        on:click={() => {
          allowClose = true
        }}>Allow closing now</button
      >
    </AdaptiveOverlay>
  {/if}
  <Popup />
{:else if form}
  <div class="form-host">
    <AdaptiveForm compact={$viewportStore.compact} label={getEmbeddedLabel('Draft form')} {busy}>
      <svelte:fragment slot="header"><h1>Draft form</h1></svelte:fragment>
      <!-- svelte-ignore a11y-label-has-associated-control -->
      <label>
        Description
        <TextArea bind:value={draft} placeholder={getEmbeddedLabel('Description')} />
      </label>
      {#each Array(24) as _, index}
        <p>Field {index + 1}: additional form content</p>
      {/each}
      <p data-id="last-field">Last field</p>
      <svelte:fragment slot="footer">
        <ModernButton
          kind="primary"
          label={getEmbeddedLabel('Continue')}
          on:click={() => {
            actions++
          }}
        />
        <button
          on:click={() => {
            busy = !busy
          }}>Toggle busy</button
        >
        <output aria-label="Action count">{actions}</output>
      </svelte:fragment>
    </AdaptiveForm>
  </div>
{:else}
  <main>
    <h1>Viewport</h1>
    <output aria-label="Viewport state">{JSON.stringify($viewportStore)}</output>
    <label>Draft <textarea bind:value={draft} /></label>
    <button on:click={stopObserving} disabled={!observing}>Stop observing</button>
  </main>
{/if}

<style>
  :global(body:has(.adaptive-overlay)) {
    min-height: 100vh;
    margin: 0;
  }
  :global(body:has(.adaptive-form)) {
    margin: 0;
    font-size: 14px;
  }

  .form-host {
    height: 100vh;
    display: flex;
    flex-direction: column;
  }

  h1 {
    margin: 0;
    font-size: 1.25rem;
  }
</style>
