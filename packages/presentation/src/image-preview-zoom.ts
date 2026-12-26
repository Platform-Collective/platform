// SPDX-License-Identifier: EPL-2.0

interface Point {
  x: number
  y: number
}

interface ZoomOptions {
  enabled: boolean
  expanded: boolean
  restoreFit: (() => void) | undefined
  file: string | undefined
  originalWidth: number | undefined
  pixelRatio: number
}

const TAP_DISTANCE = 24
const TAP_INTERVAL = 300

function midpoint (a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function distance (a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function containAxis (start: number, size: number, min: number, max: number): number {
  if (size <= max - min) return (min + max - size) / 2 - start
  return Math.min(min, Math.max(max - size, start)) - start
}

/** Zoom the fitted preview in place, keeping the image and any read-only drawing aligned. */
export function imagePreviewZoom (
  node: HTMLElement,
  options: ZoomOptions
): {
  update: (next: ZoomOptions) => void
  destroy: () => void
} {
  const events = new AbortController()
  const { signal } = events
  const pointers = new Map<number, Point>()
  let target: HTMLElement | undefined
  let image: HTMLImageElement | undefined
  let surface: HTMLElement | undefined
  let scale = 1
  let offset = { x: 0, y: 0 }
  let tapStart: (Point & { time: number }) | undefined
  let previousTap: (Point & { time: number }) | undefined
  const observer = new ResizeObserver(() => {
    if (surface !== undefined && (surface.clientWidth !== width || surface.clientHeight !== height)) reset()
  })
  let width = 0
  let height = 0

  function resetView (): void {
    target?.style.removeProperty('transform')
    surface?.removeAttribute('data-preview-zoomed')
    scale = 1
    offset = { x: 0, y: 0 }
  }

  function reset (): void {
    resetView()
    for (const id of pointers.keys()) {
      if (surface?.hasPointerCapture(id) === true) surface.releasePointerCapture(id)
    }
    pointers.clear()
    observer.disconnect()
    image = target = surface = undefined
    tapStart = previousTap = undefined
  }

  function findImage (): boolean {
    if (!options.enabled) return false
    const candidate = node.querySelector<HTMLImageElement>('img')
    if (candidate == null || candidate.naturalWidth === 0 || candidate.offsetWidth === 0) {
      return false
    }
    const layer = candidate.closest<HTMLElement>('.image-zoom-layer') ?? candidate
    if (candidate !== image || layer !== target) {
      reset()
      image = candidate
      target = layer
      surface = node
      width = surface.clientWidth
      height = surface.clientHeight
      observer.observe(surface)
    }
    return true
  }

  function actualSize (): number {
    if (image === undefined) return 1
    const naturalWidth = options.originalWidth ?? image.naturalWidth
    const original = (naturalWidth * scale) / (options.pixelRatio * image.getBoundingClientRect().width)
    return Number.isFinite(original) ? Math.max(1, original) : 1
  }

  function transform (requested: number, from: Point, to: Point): void {
    if (image === undefined || target === undefined || surface === undefined) return
    const next = Math.max(1, Math.min(Math.max(4, actualSize()), requested))
    if (next === 1) {
      resetView()
      return
    }
    const ratio = next / scale
    const layer = target.getBoundingClientRect()
    const bounds = image.getBoundingClientRect()
    const clip = surface.getBoundingClientRect()
    // Keep the point between the fingers under the gesture, then constrain the image to the viewport.
    const left = to.x + (bounds.left - from.x) * ratio
    const top = to.y + (bounds.top - from.y) * ratio
    offset.x +=
      to.x -
      from.x +
      (layer.left - from.x) * (ratio - 1) +
      containAxis(left, bounds.width * ratio, clip.left, clip.right)
    offset.y +=
      to.y -
      from.y +
      (layer.top - from.y) * (ratio - 1) +
      containAxis(top, bounds.height * ratio, clip.top, clip.bottom)
    scale = next
    target.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${scale})`
    surface.setAttribute('data-preview-zoomed', '')
  }

  function pointerDown (event: PointerEvent): void {
    if (
      event.button !== 0 ||
      pointers.size >= 2 ||
      (pointers.size > 0 && event.pointerType !== 'touch') ||
      !findImage() ||
      (event.pointerType !== 'touch' && scale === 1 && !options.expanded)
    ) {
      return
    }
    const point = { x: event.clientX, y: event.clientY }
    pointers.set(event.pointerId, point)
    tapStart = event.pointerType === 'touch' && pointers.size === 1 ? { ...point, time: event.timeStamp } : undefined
    if (tapStart === undefined) previousTap = undefined
    surface?.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function pointerMove (event: PointerEvent): void {
    const before = pointers.get(event.pointerId)
    if (before === undefined) return
    const after = { x: event.clientX, y: event.clientY }
    const other = Array.from(pointers.entries()).find(([id]) => id !== event.pointerId)?.[1]
    pointers.set(event.pointerId, after)
    if (other !== undefined) {
      const previousDistance = distance(before, other)
      if (previousDistance > 0) {
        transform((scale * distance(after, other)) / previousDistance, midpoint(before, other), midpoint(after, other))
      }
    } else {
      if (tapStart !== undefined && distance(tapStart, after) > TAP_DISTANCE) tapStart = previousTap = undefined
      if (scale > 1) transform(scale, before, after)
      else if (options.expanded) surface?.scrollBy(before.x - after.x, before.y - after.y)
    }
  }

  function pointerEnd (event: PointerEvent): void {
    if (!pointers.delete(event.pointerId)) return
    const start = tapStart
    tapStart = undefined
    if (event.type !== 'pointerup' || start === undefined || pointers.size !== 0) {
      previousTap = undefined
      return
    }
    const point = { x: event.clientX, y: event.clientY }
    if (distance(start, point) > TAP_DISTANCE || event.timeStamp - start.time > TAP_INTERVAL) {
      previousTap = undefined
      return
    }
    if (
      previousTap !== undefined &&
      event.timeStamp - previousTap.time <= TAP_INTERVAL &&
      distance(previousTap, point) <= TAP_DISTANCE
    ) {
      const original = actualSize()
      if (Math.abs(scale - original) >= 0.01) transform(original, point, point)
      else if (options.expanded) options.restoreFit?.()
      else resetView()
      previousTap = undefined
    } else {
      previousTap = { ...point, time: event.timeStamp }
    }
  }

  function wheel (event: WheelEvent): void {
    if (event.deltaY === 0 || (options.expanded && !event.ctrlKey && !event.metaKey) || !findImage()) return
    event.preventDefault()
    const point = { x: event.clientX, y: event.clientY }
    const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1)
    transform(scale * Math.exp(-delta / 300), point, point)
  }

  node.addEventListener('pointerdown', pointerDown, { signal })
  node.addEventListener('pointermove', pointerMove, { signal })
  node.addEventListener('pointerup', pointerEnd, { signal })
  node.addEventListener('pointercancel', pointerEnd, { signal })
  node.addEventListener('lostpointercapture', pointerEnd, { signal })
  node.addEventListener('wheel', wheel, { signal, passive: false })

  return {
    update (next) {
      if (
        options.enabled !== next.enabled ||
        options.expanded !== next.expanded ||
        options.file !== next.file ||
        options.originalWidth !== next.originalWidth ||
        options.pixelRatio !== next.pixelRatio
      ) {
        reset()
      }
      options = next
    },
    destroy () {
      events.abort()
      reset()
    }
  }
}
