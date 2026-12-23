<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { IntlString } from '@hcengineering/platform'
  import { translateCB } from '@hcengineering/platform'
  import { themeStore } from '@hcengineering/theme'
  import { viewportStore } from '../viewport'

  export let compact: boolean
  export let label: IntlString
  export let busy: boolean = false

  let translatedLabel = ''
  $: translateCB(label, {}, $themeStore.language, (value) => {
    translatedLabel = value
  })
</script>

<section
  class="adaptive-form"
  class:compact
  aria-label={translatedLabel}
  aria-busy={busy}
  style:--form-visible-height={$viewportStore.visibleHeight > 0 ? `${$viewportStore.visibleHeight}px` : undefined}
  style:--form-visible-width={$viewportStore.layoutWidth > 0
    ? `${$viewportStore.layoutWidth / $viewportStore.scale}px`
    : undefined}
  style:--form-offset-top={`${$viewportStore.offsetTop}px`}
  style:--form-offset-left={`${$viewportStore.offsetLeft}px`}
>
  {#if $$slots.header}
    <header><slot name="header" /></header>
  {/if}
  <div class="adaptive-form-content"><slot /></div>
  {#if $$slots.footer}
    <footer><slot name="footer" /></footer>
  {/if}
</section>

<style>
  .adaptive-form {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    width: 100%;
    height: 100%;
    max-height: var(--form-visible-height, 100vh);
    max-height: var(--form-visible-height, 100dvh);
    background: var(--theme-panel-color, var(--theme-bg-color));
  }

  header,
  footer {
    flex: 0 0 auto;
    min-width: 0;
    padding: 1rem;
    overflow-wrap: anywhere;
  }

  .adaptive-form-content {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    padding: 1rem;
    overflow: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .compact {
    position: fixed;
    top: var(--form-offset-top, 0px);
    left: var(--form-offset-left, 0px);
    width: var(--form-visible-width, 100%);
    height: var(--form-visible-height, 100vh);
    height: var(--form-visible-height, 100dvh);
    /* This frame owns the safe-area padding; its slots must not repeat it. */
    padding-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
    padding-right: var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
    padding-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
    padding-left: var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
  }

  section.adaptive-form.compact :global(input),
  section.adaptive-form.compact :global(textarea),
  section.adaptive-form.compact :global(select),
  section.adaptive-form.compact :global([contenteditable='true']) {
    font-size: max(1rem, 16px);
  }

  section.adaptive-form.compact footer :global(button),
  section.adaptive-form.compact footer :global([role='button']) {
    min-width: 44px;
    min-height: 44px;
  }
</style>
