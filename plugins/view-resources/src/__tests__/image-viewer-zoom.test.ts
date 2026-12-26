/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Blob, Ref } from '@hcengineering/core'
import { tick } from 'svelte'
import ImageViewer from '../components/viewer/ImageViewer.svelte'

jest.mock('@hcengineering/presentation', () => ({
  default: { string: { FailedToPreview: 'FailedToPreview' } },
  DrawingBoard: jest.requireActual('./DrawingBoardStub.svelte').default,
  getBlobRef: async (value: string, name: string) => ({ src: `/files/${value}/${name}` }),
  imagePreviewZoom: jest.requireActual('../../../../packages/presentation/src/image-preview-zoom').imagePreviewZoom,
  imageSizeToRatio: (value: number) => value
}))

jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('./ViewerStatusStub.svelte').default,
  Loading: jest.requireActual('./ViewerStatusStub.svelte').default
}))

interface ViewerFixture {
  viewer: ImageViewer
  scrollBy: jest.Mock
  image: HTMLImageElement
}

interface Transform {
  x: number
  y: number
  scale: number
}

// Dispatch both browser event families so a pinch must succeed before testing the remaining finger.
const touches = new Map<number, Pick<Touch, 'identifier' | 'clientX' | 'clientY' | 'target'>>()
let resize: () => void

beforeEach(() => {
  touches.clear()
  window.ResizeObserver = class {
    constructor (onResize: ResizeObserverCallback) {
      resize = () => {
        onResize([], this)
      }
    }

    observe (): void {}
    unobserve (): void {}
    disconnect (): void {}
  }
  resize = () => {}
})

async function renderViewer (
  drawingAvailable = false,
  drawingEditable = false,
  metadata = { originalWidth: 400, originalHeight: 300, pixelRatio: 1 },
  popupZoom: { expanded: boolean, restoreFit: () => void } | undefined = { expanded: false, restoreFit: () => {} },
  inline = false
): Promise<ViewerFixture> {
  const target = document.body.appendChild(document.createElement('div'))
  const viewer = new ImageViewer({
    target,
    props: {
      value: 'first' as Ref<Blob>,
      name: 'first.png',
      metadata,
      fit: true,
      popupZoom: inline ? undefined : popupZoom,
      drawingAvailable,
      drawingEditable,
      drawings: [],
      createDrawing: async () => {}
    }
  })
  await tick()
  await tick()
  const image = target.querySelector('img')
  if (image === null) throw new Error('Missing image viewer image')
  Object.defineProperties(image, {
    naturalWidth: { value: metadata.originalWidth },
    offsetWidth: { value: 400 }
  })
  const surface = target.querySelector<HTMLElement>('.image-viewer')
  if (surface === null) throw new Error('Missing image surface')
  surface.setPointerCapture = jest.fn()
  surface.hasPointerCapture = jest.fn(() => false)
  const scrollBy = jest.fn()
  surface.scrollBy = scrollBy
  trackBounds(image)
  image.dispatchEvent(new Event('load'))
  await tick()
  return { viewer, image, scrollBy }
}

it('clears loading on image error and loads the replacement image normally', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  const setLoading = jest.fn()
  const viewer = new ImageViewer({
    target,
    props: {
      value: 'bad' as Ref<Blob>,
      name: 'bad.tiff',
      metadata: undefined,
      drawingAvailable: false,
      drawingEditable: false,
      drawings: [],
      createDrawing: async () => {},
      setLoading
    }
  })
  try {
    await tick()
    expect(target.textContent).toContain('Loading')
    target.querySelector('img')?.dispatchEvent(new Event('error'))
    await tick()
    expect(target.textContent).toContain('FailedToPreview')
    expect(target.textContent).not.toContain('Loading')
    expect(setLoading).toHaveBeenLastCalledWith(false)

    viewer.$set({ value: 'good' as Ref<Blob>, name: 'good.png' })
    await tick()
    await tick()
    expect(target.textContent).not.toContain('FailedToPreview')
    expect(target.textContent).toContain('Loading')
    const image = target.querySelector('img')
    expect(image?.getAttribute('src')).toBe('/files/good/good.png')
    image?.dispatchEvent(new Event('load'))
    await tick()
    expect(target.textContent).not.toContain('Loading')
    expect(setLoading).toHaveBeenLastCalledWith(false)
  } finally {
    viewer.$destroy()
    target.remove()
  }
})

function zoomLayer (image: HTMLImageElement): HTMLElement {
  return image.closest('.image-zoom-layer') ?? image
}

function transformOf (element: HTMLElement): Transform {
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(element.style.transform)
  return match === null
    ? { x: 0, y: 0, scale: 1 }
    : { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) }
}

function trackBounds (image: HTMLImageElement, width = 400, height = 300): HTMLElement {
  const layer = zoomLayer(image)
  const surface = layer.parentElement
  if (surface === null) throw new Error('Missing viewport')
  surface.getBoundingClientRect = () => rect(0, 0, width, height)
  layer.getBoundingClientRect = () => {
    const { x, y, scale } = transformOf(layer)
    return rect(x, y, width * scale, height * scale)
  }
  image.getBoundingClientRect = () => {
    const { x, y, scale } = transformOf(layer)
    return rect(x + ((width - 400) * scale) / 2, y + ((height - 300) * scale) / 2, 400 * scale, 300 * scale)
  }
  return layer
}

function rect (left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => {} }
}

function pointer (image: HTMLImageElement, type: string, x: number, y: number, id = 0, time = 0): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
  Object.defineProperties(event, {
    pointerType: { value: id === 0 ? 'mouse' : 'touch' },
    pointerId: { value: id },
    timeStamp: { value: time }
  })
  image.dispatchEvent(event)
  if (id === 0) return
  const touch = { identifier: id, clientX: x, clientY: y, target: image }
  const ended = type === 'pointerup' || type === 'pointercancel'
  if (ended) touches.delete(id)
  else touches.set(id, touch)
  const name = type === 'pointerdown' ? 'touchstart' : ended ? 'touchend' : 'touchmove'
  const legacy = new Event(name, { bubbles: true, cancelable: true })
  Object.defineProperties(legacy, {
    touches: { value: Array.from(touches.values()) },
    changedTouches: { value: [touch] },
    timeStamp: { value: time }
  })
  image.dispatchEvent(legacy)
}

function tap (image: HTMLImageElement, time: number): void {
  pointer(image, 'pointerdown', 200, 150, 1, time)
  pointer(image, 'pointerup', 200, 150, 1, time + 30)
}

function wheel (image: HTMLImageElement, deltaY = -100, ctrlKey = false): WheelEvent {
  const event = new WheelEvent('wheel', {
    deltaY,
    ctrlKey,
    clientX: 200,
    clientY: 150,
    bubbles: true,
    cancelable: true
  })
  image.dispatchEvent(event)
  return event
}

describe('ordinary image preview zoom', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('zooms with the mouse wheel', async () => {
    const { viewer, image } = await renderViewer()
    const event = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    image.dispatchEvent(event)

    expect(transformOf(zoomLayer(image)).scale).toBeGreaterThan(1)
    expect(event.defaultPrevented).toBe(true)
    viewer.$destroy()
  })

  it('double-taps from fit to actual size and back using the image pixel ratio', async () => {
    const { viewer, image } = await renderViewer(false, false, {
      originalWidth: 6400,
      originalHeight: 4800,
      pixelRatio: 2
    })
    const layer = trackBounds(image)

    tap(image, 0)
    expect(transformOf(layer).scale).toBe(1)
    tap(image, 100)
    expect(transformOf(layer).scale).toBe(8)
    tap(image, 500)
    tap(image, 600)
    expect(transformOf(layer)).toEqual({ x: 0, y: 0, scale: 1 })
    viewer.$destroy()
  })

  it('can wheel-zoom past 5× to the actual size of a large image', async () => {
    const { viewer, image } = await renderViewer(false, false, {
      originalWidth: 3200,
      originalHeight: 2400,
      pixelRatio: 1
    })
    const layer = trackBounds(image)

    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -2000, bubbles: true, cancelable: true }))
    expect(transformOf(layer).scale).toBe(8)
    viewer.$destroy()
  })

  it('allows normal scrolling over an inline viewer even when fitted', async () => {
    const { viewer, image } = await renderViewer(false, false, undefined, undefined, true)
    expect(wheel(image).defaultPrevented).toBe(false)
    expect(zoomLayer(image).style.touchAction).not.toBe('none')
    viewer.$destroy()
  })

  it('restores fit when a panned 5× viewport shrinks', async () => {
    const { viewer, image } = await renderViewer(false, false, {
      originalWidth: 2000,
      originalHeight: 1500,
      pixelRatio: 1
    })
    const layer = zoomLayer(image)
    wheel(image, -2000)
    pointer(image, 'pointerdown', 200, 150)
    pointer(image, 'pointermove', 10000, 150)
    expect(transformOf(layer).scale).toBe(5)
    Object.defineProperty(layer.parentElement, 'clientWidth', { value: 390 })
    resize()
    expect(transformOf(layer)).toEqual({ x: 0, y: 0, scale: 1 })
    viewer.$destroy()
  })

  it('clears zoom on expansion and allows native wheel scrolling and drag scrolling', async () => {
    const { viewer, image, scrollBy } = await renderViewer()
    const restoreFit = jest.fn()
    wheel(image)
    expect(transformOf(zoomLayer(image)).scale).toBeGreaterThan(1)
    viewer.$set({ popupZoom: { expanded: true, restoreFit } })
    await tick()
    expect(transformOf(zoomLayer(image)).scale).toBe(1)
    expect(wheel(image).defaultPrevented).toBe(false)
    pointer(image, 'pointerdown', 200, 150)
    pointer(image, 'pointermove', 120, 110)
    pointer(image, 'pointerup', 120, 110)
    expect(scrollBy).toHaveBeenCalledWith(80, 40)
    tap(image, 0)
    tap(image, 100)
    expect(restoreFit).toHaveBeenCalledTimes(1)
    expect(wheel(image, -100, true).defaultPrevented).toBe(true)
    viewer.$destroy()
  })

  it('pans immediately with the finger left after a pinch', async () => {
    const { viewer, image } = await renderViewer()
    const layer = zoomLayer(image)
    pointer(image, 'pointerdown', 100, 150, 1)
    pointer(image, 'pointerdown', 200, 150, 2)
    pointer(image, 'pointermove', 300, 150, 2)
    pointer(image, 'pointerup', 300, 150, 2)
    const before = transformOf(layer)
    expect(before.scale).toBe(2)
    pointer(image, 'pointermove', 125, 150, 1)
    expect(transformOf(layer).x - before.x).toBeCloseTo(25)
    pointer(image, 'pointermove', 10000, 150, 1)
    expect(transformOf(layer).x).toBe(0)
    pointer(image, 'pointercancel', 10000, 150, 1)
    pointer(image, 'pointermove', 10, 150, 1)
    expect(transformOf(layer).x).toBe(0)
    viewer.$destroy()
  })

  it('keeps an off-center wheel anchor stable across successive zooms', async () => {
    const { viewer, image } = await renderViewer()
    for (let index = 0; index < 2; index++) {
      image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 50, clientY: 60, bubbles: true }))
    }
    const { x, y, scale } = transformOf(zoomLayer(image))
    expect(scale).toBeCloseTo(Math.exp(200 / 300))
    expect(x).toBeCloseTo(50 * (1 - scale))
    expect(y).toBeCloseTo(60 * (1 - scale))
    viewer.$destroy()
  })

  it('follows the moving center of a pinch', async () => {
    const { viewer, image } = await renderViewer()
    pointer(image, 'pointerdown', 100, 100, 1)
    pointer(image, 'pointerdown', 200, 100, 2)
    pointer(image, 'pointermove', 300, 100, 2)
    pointer(image, 'pointermove', 150, 100, 1)
    const { x, y, scale } = transformOf(zoomLayer(image))
    expect(scale).toBeCloseTo(1.5)
    expect(x).toBeCloseTo(0)
    expect(y).toBeCloseTo(-50)
    viewer.$destroy()
  })

  it('bounds mouse panning by the image inside a larger wrapper', async () => {
    const { viewer, image } = await renderViewer()
    const layer = trackBounds(image, 800, 600)
    wheel(image, -400)
    pointer(image, 'pointerdown', 400, 300)
    pointer(image, 'pointermove', 10000, 300)
    expect(image.getBoundingClientRect().left).toBeCloseTo(0)
    pointer(image, 'pointermove', 9900, 300)
    expect(image.getBoundingClientRect().left).toBeCloseTo(-100)
    expect(transformOf(layer).scale).toBeGreaterThan(2)
    viewer.$destroy()
  })

  it('pauses zoom gestures while drawing is editable', async () => {
    const { viewer, image } = await renderViewer(true, true)
    const layer = zoomLayer(image)
    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    pointer(image, 'pointerdown', 200, 150)
    pointer(image, 'pointermove', 300, 150)

    expect(transformOf(layer)).toEqual({ x: 0, y: 0, scale: 1 })
    viewer.$set({ drawingEditable: false })
    await tick()
    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    expect(transformOf(layer).scale).toBeGreaterThan(1)
    viewer.$destroy()
  })

  it('resets zoom when drawing becomes editable', async () => {
    const { viewer, image } = await renderViewer(true, false)
    const layer = zoomLayer(image)
    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 50, clientY: 60, bubbles: true }))
    expect(transformOf(layer).scale).toBeGreaterThan(1)

    viewer.$set({ drawingEditable: true })
    await tick()

    expect(transformOf(layer)).toEqual({ x: 0, y: 0, scale: 1 })
    viewer.$destroy()
  })

  it('scales the drawing overlay with the image', async () => {
    const { viewer, image } = await renderViewer(true)
    const layer = image.closest<HTMLElement>('.image-zoom-layer')
    expect(layer).not.toBeNull()
    if (layer === null) throw new Error('Missing shared zoom layer')
    expect(document.querySelector('[data-testid="drawing-overlay"]')?.closest('.image-zoom-layer')).toBe(layer)

    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    expect(transformOf(layer).scale).toBeGreaterThan(1)
    viewer.$destroy()
  })

  it.each([390, 1280])('keeps responsive image bounds at %i px', async (width) => {
    window.innerWidth = width
    const { viewer, image } = await renderViewer()

    expect(image.style.maxWidth).toBe('min(400px, 100%)')
    expect(image.style.maxHeight).toBe('min(300px, 100%)')
    viewer.$destroy()
  })

  it('resets zoom for a new image and removes gestures on destroy and reopen', async () => {
    const { viewer, image } = await renderViewer()
    image.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    viewer.$set({ value: 'second' as Ref<Blob>, name: 'second.png' })
    await tick()
    await tick()

    expect(transformOf(zoomLayer(image)).scale).toBe(1)
    pointer(image, 'pointerdown', 100, 100, 1)
    viewer.$destroy()
    pointer(image, 'pointermove', 200, 100, 1)
    expect(wheel(image).defaultPrevented).toBe(false)

    const reopened = await renderViewer()
    expect(transformOf(zoomLayer(reopened.image)).scale).toBe(1)
    reopened.viewer.$destroy()
  })
})
