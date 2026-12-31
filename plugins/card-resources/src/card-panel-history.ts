// SPDX-License-Identifier: EPL-2.0

export interface PanelLocation {
  fragment: string
  _id: string
  _class: string
}

export function getPanelLocation (fragment: string | undefined, component: unknown): PanelLocation | undefined {
  if (fragment === undefined || fragment === '') return

  try {
    const [panelComponent, _id, _class] = decodeURIComponent(fragment).split('|')
    if (panelComponent !== component || _id === undefined || _class === undefined) return

    return { fragment, _id, _class }
  } catch {
    return undefined
  }
}

export interface CardListLocation {
  space: string | undefined
  _class: string | undefined
}

/**
 * Selects the space and type of the list behind a card panel. The list keeps its own type
 * (path segment 4) while a card panel is open; the type of the opened card is not used.
 */
export function getCardListLocation (path: string[]): CardListLocation {
  return { space: path[3] === 'type' ? undefined : path[3], _class: path[4] }
}

/**
 * Tracks the card panels opened one after another so that Escape can step back.
 *
 * The history behaves like a browser stack: opening a card pushes the previous one,
 * and opening a link that points back to the card directly below the current one
 * counts as "back" and pops it. Following a link back to an earlier card therefore
 * shortens the history: A -> B -> A leaves no history, while A -> B -> C -> B leaves A.
 */
export class PanelHistory {
  private current: string | undefined
  private readonly items: string[] = []

  update (fragment: string | undefined): void {
    if (fragment === this.current) return

    if (fragment === undefined) {
      this.current = undefined
      this.items.length = 0
      return
    }

    if (fragment === this.items[this.items.length - 1]) {
      this.items.pop()
      this.current = fragment
      return
    }

    if (this.current !== undefined) {
      this.items.push(this.current)
    }
    this.current = fragment
  }

  back (): string | undefined {
    const fragment = this.items.pop()
    // Nothing to go back to: the open card stays current, so a later card can still return to it.
    if (fragment !== undefined) this.current = fragment
    return fragment
  }
}

export const cardPanelHistory = new PanelHistory()
