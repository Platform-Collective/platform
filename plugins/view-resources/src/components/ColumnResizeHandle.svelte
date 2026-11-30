<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher, onDestroy } from 'svelte'

  export let width: number
  export let minWidth = 80
  export let maxWidth = 800
  export let labelledBy: string | undefined = undefined

  const dispatch = createEventDispatcher<{ preview: number, commit: number }>()

  let resizing = false
  let moved = false
  let startX = 0
  let startWidth = 0

  function clamp(value: number): number {
    return Math.min(maxWidth, Math.max(minWidth, Math.round(value)))
  }

  function currentWidth(element: HTMLElement): number {
    const measured = element.parentElement?.getBoundingClientRect().width
    return measured !== undefined && measured > 0 ? measured : width
  }

  function onWindowMove(event: MouseEvent): void {
    if (!resizing || (!moved && event.clientX === startX)) return
    moved = true
    dispatch('preview', clamp(startWidth + event.clientX - startX))
  }

  function onWindowUp(event: MouseEvent): void {
    if (!resizing || event.button !== 0) return
    resizing = false
    window.removeEventListener('mousemove', onWindowMove)
    window.removeEventListener('mouseup', onWindowUp)
    if (moved || event.clientX !== startX) dispatch('commit', clamp(startWidth + event.clientX - startX))
  }

  function onMouseDown(event: MouseEvent): void {
    if (event.button !== 0 || resizing) return
    event.preventDefault()
    event.stopPropagation()
    resizing = true
    moved = false
    startX = event.clientX
    startWidth = currentWidth(event.currentTarget as HTMLElement)
    window.addEventListener('mousemove', onWindowMove)
    window.addEventListener('mouseup', onWindowUp)
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    const actualWidth = currentWidth(event.currentTarget as HTMLElement)
    dispatch('commit', clamp(actualWidth + (event.key === 'ArrowRight' ? 8 : -8)))
  }

  onDestroy(() => {
    window.removeEventListener('mousemove', onWindowMove)
    window.removeEventListener('mouseup', onWindowUp)
  })
</script>

<div
  class="resize-handle"
  class:resizing
  role="separator"
  aria-orientation="vertical"
  aria-valuemin={minWidth}
  aria-valuemax={maxWidth}
  aria-valuenow={width}
  aria-labelledby={labelledBy}
  tabindex="0"
  on:mousedown={onMouseDown}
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
