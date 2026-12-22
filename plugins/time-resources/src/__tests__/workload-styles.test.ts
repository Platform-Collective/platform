// SPDX-License-Identifier: EPL-2.0

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The style rules the workload view relies on for light and dark and for narrow screens. A test in jsdom renders
 * no layout, so the rules are read from the sources: the colors come from the theme alone, the hours never break,
 * and the grid scrolls where it does not fit. The contrast of the colors the view writes on each other is measured
 * from the theme sources.
 */

const components = resolve(__dirname, '../components/team/workload')
const theme = resolve(__dirname, '../../../../packages/theme/styles')
const FILES = ['Workload.svelte', 'WorkloadGrid.svelte', 'WorkloadCell.svelte', 'WorkloadList.svelte']

/** The source of a component; `undefined` while the component does not exist. */
function source (file: string): string | undefined {
  const path = resolve(components, file)
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

/** The declarations of the first top-level rule with a selector; `undefined` without the component. */
function declarations (css: string | undefined, selector: string): string | undefined {
  if (css === undefined) return undefined
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{([^}]*)`))?.[2] ?? ''
}

const style = (file: string): string | undefined => source(file)?.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]

/** A color written out, not taken from a theme variable. */
const LITERAL_COLOR = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i

it('takes every color from the theme, so that light and dark get theirs', () => {
  const styles = FILES.map((file) => [file, style(file)] as const)

  expect(styles.map(([file, css]) => [file, css?.match(LITERAL_COLOR) ?? null])).toEqual(
    FILES.map((file) => [file, null])
  )
  for (const [variable, file] of [
    ['--theme-content-color', 'WorkloadCell.svelte'],
    ['--global-secondary-TextColor', 'WorkloadCell.svelte'],
    ['--theme-button-warning-color', 'WorkloadCell.svelte'],
    ['--theme-table-border-color', 'WorkloadGrid.svelte'],
    ['--theme-table-header-color', 'WorkloadGrid.svelte'],
    ['--theme-popup-divider', 'WorkloadList.svelte'],
    ['--theme-popup-hover', 'WorkloadList.svelte']
  ] as const) {
    expect(style(file)).toContain(`var(${variable})`)
  }
  // The background of the list is the one of every popup.
  expect(source('WorkloadList.svelte')).toContain('class="workload-list antiPopup"')
})

it('keeps the hours on one line and lets a cell grow with its number instead of cutting it off', () => {
  const cell = style('WorkloadCell.svelte')
  const list = style('WorkloadList.svelte')

  expect(declarations(cell, '.hours')).toContain('white-space: nowrap')
  expect(declarations(list, '.hours')).toContain('white-space: nowrap')
  expect(declarations(list, '.hours')).toContain('flex-shrink: 0')
  expect(declarations(cell, '.workload-cell')).toContain('min-width: 4.5rem')
  expect(declarations(cell, '.workload-cell')).toContain('grid-template-columns: auto 1rem')
  expect(declarations(cell, '.workload-cell')).not.toContain('overflow')
  expect(declarations(cell, '.hours')).not.toContain('overflow')
})

it('scrolls the grid where it does not fit and keeps the weeks and the persons in view', () => {
  const grid = style('WorkloadGrid.svelte')

  expect(declarations(grid, '.workload-grid')).toContain('overflow: auto')
  expect(grid?.match(/position: sticky/g)).toHaveLength(3)
  expect(declarations(grid, '.week')).toContain('min-width: 4.5rem')
  expect(grid).toContain('@container (max-width: 30rem)')
})

type Theme = 'dark' | 'light'
interface Color {
  rgb: number[]
  alpha: number
}

const sheets = ['_colors.scss', '_lumia-colors.scss'].map((name) => readFileSync(resolve(theme, name), 'utf8'))

/** The custom properties a top-level rule of the theme declares. */
function tokens (selector: string): Map<string, string> {
  const found = new Map<string, string>()
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rule = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`)
  for (const sheet of sheets) {
    for (const declaration of rule.exec(sheet)?.[2]?.matchAll(/(--[\w-]+):\s*([^;]+);/g) ?? []) {
      found.set(declaration[1], declaration[2].trim())
    }
  }
  return found
}

const common = tokens('*')
const themes: Record<Theme, Map<string, string>> = {
  dark: new Map([...common, ...tokens('.theme-dark')]),
  light: new Map([...common, ...tokens(':is(:root, .theme-light)'), ...tokens('.theme-light')])
}

/** The solid color a theme variable stands for; `undefined` when it is not one. */
function color (name: string, theme: Theme): Color | undefined {
  const seen = new Set<string>()
  let value: string | undefined = name
  while (value !== undefined && value.startsWith('--') && !seen.has(value)) {
    seen.add(value)
    value = themes[theme].get(value)
  }
  if (value === undefined) return undefined
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  if (hex !== null) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1]
    return { rgb: [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16)), alpha: 1 }
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(value)
  if (rgb === null) return undefined
  return {
    rgb: [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])],
    alpha: rgb[4] === undefined ? 1 : Number(rgb[4])
  }
}

/** A color with its transparency over an opaque one. */
const blend = (front: Color, back: Color): Color => ({
  rgb: front.rgb.map((channel, index) => channel * front.alpha + back.rgb[index] * (1 - front.alpha)),
  alpha: 1
})

function luminance ({ rgb }: Color): number {
  const channels = rgb.map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

/** The WCAG 2.1 contrast ratio of a foreground over a background, with an optional tint in between. */
function contrast (foreground: string, background: string, theme: Theme, tint?: string): number {
  const front = color(foreground, theme)
  const back = color(background, theme)
  const layer = tint === undefined ? undefined : color(tint, theme)
  if (front === undefined || back === undefined || (tint !== undefined && layer === undefined)) {
    throw new Error(`Not a solid color: ${foreground}, ${background}, ${String(tint)}`)
  }
  const surface = layer === undefined ? back : blend(layer, back)
  const a = luminance(blend(front, surface))
  const b = luminance(surface)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const PANEL = '--theme-panel-color'
const HEADER = '--theme-table-header-color'
const POPUP = '--theme-popup-color'
const CURRENT_WEEK = '--theme-calendar-today-bgcolor'
const POINTER = '--theme-button-hovered'
const TEXT = '--theme-content-color'
const MUTED = '--global-secondary-TextColor'
const WARNING = '--theme-button-warning-color'

interface Writing {
  place: string
  /** The color of the text. */
  text: string
  /** The color behind it. */
  background: string
  /** The color between them, if the view tints the background there. */
  tint?: string
}

/** What the view writes on what. */
const WRITING: Writing[] = [
  { place: 'hours', text: TEXT, background: PANEL },
  { place: 'hours on the current week', text: TEXT, background: PANEL, tint: CURRENT_WEEK },
  { place: 'hours under the pointer', text: TEXT, background: PANEL, tint: POINTER },
  { place: 'hours of a week without work', text: MUTED, background: PANEL },
  { place: 'overloaded hours', text: WARNING, background: PANEL },
  { place: 'overloaded hours on the current week', text: WARNING, background: PANEL, tint: CURRENT_WEEK },
  { place: 'overloaded hours under the pointer', text: WARNING, background: PANEL, tint: POINTER },
  { place: 'the day of the week in the header', text: MUTED, background: HEADER },
  { place: 'the title of the persons in the header', text: MUTED, background: HEADER },
  { place: 'the lines of the list', text: TEXT, background: POPUP },
  { place: 'the week of the list', text: '--theme-caption-color', background: POPUP },
  { place: 'the range of the week in the list', text: MUTED, background: POPUP },
  { place: 'the identifiers in the list', text: MUTED, background: POPUP },
  { place: 'the level in the list', text: WARNING, background: POPUP }
]

describe.each(['dark', 'light'] as const)('%s theme', (theme: Theme) => {
  it.each(WRITING)('$place stays readable', ({ text, background, tint }) => {
    expect(contrast(text, background, theme, tint)).toBeGreaterThanOrEqual(4.5)
  })
})
