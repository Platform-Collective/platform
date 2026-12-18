<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { Analytics } from '@hcengineering/analytics'
  import type { IntlString } from '@hcengineering/platform'
  import { translateCB } from '@hcengineering/platform'
  import { themeStore } from '@hcengineering/theme'
  import { afterUpdate, onMount } from 'svelte'
  import type { Action } from 'svelte/action'
  import { closeOverlay, isOverlayPopupChild } from '../overlay'
  import { popupstore } from '../popups'
  import { portal } from '../portal'
  import ui from '../plugin'
  import { viewportStore } from '../viewport'
  import Label from './Label.svelte'

  export let label: IntlString
  export let closeLabel: IntlString = ui.string.Close

  let host: HTMLDivElement
  let dialog: HTMLElement
  let translatedLabel = ''
  let translatedCloseLabel = ''
  let failed = false
  let refresh: () => void = () => {}
  $: translateCB(label, {}, $themeStore.language, (value) => {
    translatedLabel = value
  })
  $: translateCB(closeLabel, {}, $themeStore.language, (value) => {
    translatedCloseLabel = value
  })
  afterUpdate(() => {
    refresh()
  })

  async function close(): Promise<void> {
    failed = false
    try {
      await closeOverlay()
    } catch (error) {
      failed = true
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    }
  }

  const putInBody: Action<HTMLDivElement> = (element) => portal(element, element.ownerDocument.body)

  onMount(() => {
    const doc = host.ownerDocument
    const previousOverflow = doc.body.style.overflow
    doc.body.style.overflow = 'hidden'
    const blocked = new Map<HTMLElement, boolean>()
    let focusRoot: HTMLElement = dialog

    function restore(): void {
      for (const [element, inert] of blocked) element.inert = inert
      blocked.clear()
    }

    const focusables = (): HTMLElement[] =>
      Array.from(
        focusRoot.querySelectorAll<HTMLElement>(
          'button, a[href], input, textarea, select, [tabindex], [contenteditable="true"]'
        )
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.matches(':disabled') &&
          element.closest('[inert], [hidden], [aria-hidden="true"]') === null &&
          element.getClientRects().length > 0
      )

    function focusFirst(): void {
      ;(focusables()[0] ?? focusRoot).focus({ preventScroll: true })
    }

    refresh = () => {
      restore()
      const popups = Array.from(doc.querySelectorAll<HTMLElement>('[data-overlay-popup-id]'))
      const ancestors = popups.filter((element) => !isOverlayPopupChild(element.dataset.overlayPopupId ?? ''))
      // The portal follows its ancestors in paint order, below any later child popup.
      host.style.zIndex = String(
        Math.max(9990, ...ancestors.map((element) => Number.parseInt(getComputedStyle(element).zIndex) || 0))
      )
      const top = $popupstore.filter((popup) => popup.dock !== true && isOverlayPopupChild(popup.id)).at(-1)
      const child = top === undefined ? undefined : popups.find((element) => element.dataset.overlayPopupId === top.id)
      const allowed: HTMLElement[] = [child ?? host]
      if (child !== undefined) {
        const backdrop = child.nextElementSibling
        if (backdrop instanceof HTMLElement && backdrop.classList.contains('modal-overlay')) allowed.push(backdrop)
      }
      const block = (element: HTMLElement): void => {
        if (allowed.includes(element)) return
        if (allowed.some((region) => element.contains(region))) {
          for (const child of Array.from(element.children)) if (child instanceof HTMLElement) block(child)
        } else {
          blocked.set(element, element.inert)
          element.inert = true
        }
      }
      for (const element of Array.from(doc.body.children)) if (element instanceof HTMLElement) block(element)
      focusRoot = child ?? dialog
      if (!focusRoot.contains(doc.activeElement)) focusFirst()
    }

    function keydown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        void close()
      } else if (event.key === 'Tab') {
        const targets = focusables()
        const first = targets[0]
        const last = targets[targets.length - 1]
        if (
          first === undefined ||
          (event.shiftKey ? doc.activeElement === first : doc.activeElement === last) ||
          !focusRoot.contains(doc.activeElement)
        ) {
          event.preventDefault()
          ;(event.shiftKey ? (last ?? focusRoot) : (first ?? focusRoot)).focus({ preventScroll: true })
        }
      }
    }

    function focusin(event: FocusEvent): void {
      if (event.target instanceof Node && !focusRoot.contains(event.target)) focusFirst()
    }

    const observer = new MutationObserver(() => {
      refresh()
    })
    observer.observe(doc.body, { childList: true, subtree: true })
    doc.addEventListener('keydown', keydown, true)
    doc.addEventListener('focusin', focusin, true)
    refresh()
    return () => {
      refresh = () => {}
      observer.disconnect()
      doc.removeEventListener('keydown', keydown, true)
      doc.removeEventListener('focusin', focusin, true)
      restore()
      doc.body.style.overflow = previousOverflow
    }
  })
</script>

<div class="adaptive-overlay" bind:this={host} use:putInBody>
  <button class="backdrop" tabindex="-1" aria-label={translatedCloseLabel} on:click={close} />
  <section
    class="sheet"
    class:compact={$viewportStore.compact}
    role="dialog"
    aria-modal="true"
    aria-label={translatedLabel}
    tabindex="-1"
    bind:this={dialog}
    style:--overlay-top={`${$viewportStore.offsetTop}px`}
    style:--overlay-left={`${$viewportStore.offsetLeft}px`}
    style:--overlay-width={$viewportStore.layoutWidth > 0
      ? `${$viewportStore.layoutWidth / $viewportStore.scale}px`
      : undefined}
    style:--overlay-height={$viewportStore.visibleHeight > 0 ? `${$viewportStore.visibleHeight}px` : undefined}
  >
    <header>
      <h2>{translatedLabel}</h2>
      <button aria-label={translatedCloseLabel} on:click={close}>×</button>
    </header>
    <div class="content"><slot /></div>
    {#if failed}<p role="alert"><Label label={ui.string.UnableToCloseOverlay} /></p>{/if}
    {#if $$slots.footer}<footer><slot name="footer" /></footer>{/if}
  </section>
</div>

<style>
  .adaptive-overlay {
    position: fixed;
    z-index: 9990;
    inset: 0;
  }

  .backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    background: rgb(0 0 0 / 40%);
  }

  .sheet {
    position: absolute;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    top: var(--overlay-top, 0px);
    left: var(--overlay-left, 0px);
    width: var(--overlay-width, 100%);
    height: var(--overlay-height, 100vh);
    height: var(--overlay-height, 100dvh);
    min-width: 0;
    min-height: 0;
    background: var(--theme-panel-color, white);
    color: var(--theme-content-color, black);
    padding: var(--safe-area-inset-top, env(safe-area-inset-top, 0px))
      var(--safe-area-inset-right, env(safe-area-inset-right, 0px))
      var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))
      var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
  }

  .sheet:not(.compact) {
    max-width: 40rem;
    left: max(var(--overlay-left, 0px), calc(50% - 20rem));
  }

  header,
  footer {
    flex: 0 0 auto;
    padding: 0.75rem;
    overflow-wrap: anywhere;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  h2 {
    margin: 0;
    font-size: 1.25rem;
  }
  header button {
    min-width: 44px;
    min-height: 44px;
  }
  .content {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 0.75rem;
  }
  .compact :global(input),
  .compact :global(textarea),
  .compact :global(select) {
    font-size: max(1rem, 16px);
  }
</style>
