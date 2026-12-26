// SPDX-License-Identifier: EPL-2.0

export interface ScrollContent {
  scrollHeight: number
  scrollTop: number
}

export interface ScrollHeightCheck {
  start: () => void
  cancel: () => void
}

export function createScrollHeightCheck (
  getContent: () => ScrollContent | null | undefined,
  restore: (content: ScrollContent) => void
): ScrollHeightCheck {
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastScrollHeight = -1
  let count = 0
  const waitCount = 10

  const start = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const content = getContent()
      if (content == null) {
        return
      }
      if (lastScrollHeight <= content.scrollHeight && count <= waitCount) {
        count = lastScrollHeight < content.scrollHeight ? 0 : count + 1
        lastScrollHeight = content.scrollHeight
        start()
      } else {
        lastScrollHeight = -1
        count = 0
        restore(content)
      }
    }, 50)
  }

  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
    lastScrollHeight = -1
    count = 0
  }

  return { start, cancel }
}
