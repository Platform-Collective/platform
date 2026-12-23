<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { PlatformError, setPlatformStatus, translateCB, unknownError } from '@hcengineering/platform'
  import { themeStore } from '@hcengineering/theme'
  import { getContext } from 'svelte'
  import type { Readable } from 'svelte/store'
  import { getLanguageItems } from '../language-options'
  import ui from '../plugin'
  import Language from './internal/icons/Language.svelte'
  import Label from './Label.svelte'

  const { languagePreference, setLanguage } = getContext<{
    languagePreference: Readable<string | null>
    setLanguage: (language: string | null) => Promise<void>
  }>('lang')

  const automatic = 'automatic'
  const items = [{ id: automatic, label: ui.string.BrowserLanguage }, ...getLanguageItems()]

  $: selected = items.find((item) => item.id === $languagePreference)?.id ?? automatic

  let ariaLabel: string | undefined
  let translationRequest = 0
  $: {
    const request = ++translationRequest
    translateCB(ui.string.Language, {}, $themeStore.language, (result) => {
      if (request === translationRequest) {
        ariaLabel = result
      }
    })
  }

  async function selectLanguage(event: Event & { currentTarget: HTMLSelectElement }): Promise<void> {
    const language = event.currentTarget.value
    try {
      await setLanguage(language === automatic ? null : language)
    } catch (error) {
      await setPlatformStatus(error instanceof PlatformError ? error.status : unknownError(error))
    }
  }
</script>

<div class="language-selector">
  <span class="icon" aria-hidden="true"><Language size="small" /></span>
  <select data-id="language-selector" aria-label={ariaLabel} value={selected} on:change={selectLanguage}>
    {#each items as item (item.id)}
      <option value={item.id}><Label label={item.label} /></option>
    {/each}
  </select>
</div>

<style lang="scss">
  .language-selector {
    position: relative;
    display: flex;
    align-items: center;
    max-width: 100%;
    color: var(--theme-dark-color);

    .icon {
      position: absolute;
      left: 0.5rem;
      display: flex;
      pointer-events: none;
    }

    select {
      min-width: 0;
      max-width: 100%;
      height: 2rem;
      padding: 0 0.5rem 0 1.875rem;
      font: inherit;
      text-overflow: ellipsis;
      color: var(--theme-content-color);
      background-color: transparent;
      border: 1px solid transparent;
      border-radius: 0.375rem;
      cursor: pointer;

      &:hover {
        color: var(--theme-caption-color);
        background-color: var(--theme-button-hovered);
      }

      &:focus-visible {
        border-color: var(--primary-edit-border-color);
        outline: none;
      }
    }

    option {
      color: var(--theme-caption-color);
      background-color: var(--theme-popup-color);
    }
  }
</style>
