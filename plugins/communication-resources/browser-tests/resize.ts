// SPDX-License-Identifier: EPL-2.0

export function resizeObserver (
  element: Element,
  onResize: (element: Element) => void
): { destroy: () => void } {
  const observer = new ResizeObserver(() => {
    onResize(element)
  })
  observer.observe(element)
  return {
    destroy: () => {
      observer.disconnect()
    }
  }
}
