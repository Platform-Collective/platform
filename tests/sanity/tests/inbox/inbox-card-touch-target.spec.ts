// SPDX-License-Identifier: EPL-2.0
import { devices, expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const root = resolve(__dirname, '../../../..')
const theme = resolve(root, 'packages/theme')
const sass = createRequire(resolve(theme, 'package.json'))('sass') as {
  compile: (filename: string, options: { logger: { warn: () => void } }) => { css: string }
  compileString: (source: string) => { css: string }
}

function componentStyles (path: string): string {
  const component = readFileSync(resolve(root, path), 'utf8')
  const style = component.match(/<style\b[^>]*>([\s\S]*?)<\/style>/)?.[1]
  if (style === undefined) throw new Error(`Missing component stylesheet: ${path}`)
  // The fixture uses the production classes without Svelte's generated scope classes.
  return sass.compileString(style.replace(/:global\(([^()]*)\)/g, '$1')).css
}

async function mountCard (page: Page): Promise<void> {
  await page.setContent(`<!doctype html><html class="theme-light">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <div class="inbox-card">
      <div class="inbox-card__header">
        <div class="overflow-label">An Inbox entry with a title that occupies the available header space</div>
        <div class="inbox-card__remove">
          <label class="checkbox-container medium todo circle">
            <input class="chBox" type="checkbox" aria-label="Select">
            <span class="checkSVG"></span>
          </label>
        </div>
      </div>
      <div class="inbox-card__content">
        <div class="inbox-card__notifications">Notification preview</div>
      </div>
    </div>`)
  const css = sass.compile(resolve(theme, 'styles/global.scss'), { logger: { warn: () => {} } }).css
  await page.addStyleTag({ content: css })
  for (const component of [
    'packages/ui/src/components/CheckBox.svelte',
    'plugins/inbox-resources/src/components/InboxCard.svelte'
  ]) {
    await page.addStyleTag({ content: componentStyles(component) })
  }
}

test.describe('Inbox card selection on touch', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    userAgent: devices['Pixel 7'].userAgent,
    viewport: { width: 390, height: 844 }
  })

  test('accepts a tap at the lower edge of the enlarged label', async ({ page }) => {
    await mountCard(page)
    const target = await page.locator('label.checkbox-container').boundingBox()
    if (target === null) throw new Error('Inbox card selection label is missing')
    expect(target.width).toBeGreaterThanOrEqual(44)
    expect(target.height).toBeGreaterThanOrEqual(44)
    await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height - 1)
    await expect(page.getByRole('checkbox', { name: 'Select' })).toBeChecked()
  })
})

test.describe('Inbox card selection on desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('keeps the compact label', async ({ page }) => {
    await mountCard(page)
    const target = await page.locator('label.checkbox-container').boundingBox()
    if (target === null) throw new Error('Inbox card selection label is missing')
    expect(target.width).toBeLessThan(44)
    expect(target.height).toBeLessThan(44)
  })
})
