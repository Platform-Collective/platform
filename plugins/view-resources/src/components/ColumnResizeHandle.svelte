<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher, onDestroy } from 'svelte'

  export let width: number
  export let minWidth = 80
  export let maxWidth = 800
  export let labelledBy: string | undefined = undefined

  const dispatch = createEventDispatcher<{ preview: number, commit: number, cancel: void }>()

  let pointer: number | undefined
  let startX = 0
  let startWidth = 0

  function clamp(value: number): number {
    return Math.min(maxWidth, Math.max(minWidth, Math.round(value)))
  }

  function currentWidth(element: HTMLElement): number {
    return element.parentElement?.getBoundingClientRect().width ?? width
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || pointer !== undefined) return
    const element = event.currentTarget as HTMLElement
    event.preventDefault()
    element.focus()
    element.setPointerCapture(event.pointerId)
    pointer = event.pointerId
    startX = event.clientX
    startWidth = currentWidth(element)
  }

  function onPointerMove(event: PointerEvent): void {
    if (pointer === event.pointerId) dispatch('preview', clamp(startWidth + event.clientX - startX))
  }

  function onPointerUp(event: PointerEvent): void {
    if (pointer !== event.pointerId) return
    pointer = undefined
    if (event.clientX !== startX) {
      dispatch('commit', clamp(startWidth + event.clientX - startX))
    } else {
      dispatch('cancel')
    }
  }

  function cancel(event: PointerEvent): void {
    if (pointer !== event.pointerId) return
    pointer = undefined
    dispatch('cancel')
  }

  onDestroy(() => {
    if (pointer !== undefined) dispatch('cancel')
  })

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    const actualWidth = currentWidth(event.currentTarget as HTMLElement)
    dispatch('commit', clamp(actualWidth + (event.key === 'ArrowRight' ? 8 : -8)))
  }
</script>

<div
  class="resize-handle"
  class:resizing={pointer !== undefined}
  role="separator"
  aria-orientation="vertical"
  aria-valuemin={minWidth}
  aria-valuemax={maxWidth}
  aria-valuenow={width}
  aria-labelledby={labelledBy}
  tabindex="0"
  on:pointerdown|stopPropagation={onPointerDown}
  on:pointermove={onPointerMove}
  on:pointerup={onPointerUp}
  on:pointercancel={cancel}
  on:lostpointercapture={cancel}
  on:keydown={onKeyDown}
/>

<style lang="scss">
  .resize-handle {
    position: absolute;
    top: 0;
    right: 0;
    width: 6px;
    height: 100%;
    cursor: col-resize;
    background: transparent;
    touch-action: none;
  }
  .resize-handle:hover,
  .resize-handle:focus-visible,
  .resize-handle.resizing {
    background: color-mix(in srgb, var(--theme-content-color) 25%, transparent);
    outline: none;
  }
</style>
