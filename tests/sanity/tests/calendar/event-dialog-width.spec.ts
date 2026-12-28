// SPDX-License-Identifier: EPL-2.0

import { devices, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const calendar = resolve(__dirname, '../../../../plugins/calendar-resources')
const calendarRequire = createRequire(resolve(calendar, 'package.json'))
const sass = calendarRequire('sass') as { compileString: (source: string) => { css: string } }

test.use({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } })

for (const component of ['CreateEvent', 'EditEvent']) {
  test(`${component} fits the event dialog inside the phone viewport`, async ({ page }) => {
    const source = await readFile(resolve(calendar, 'src/components', `${component}.svelte`), 'utf8')
    const style = /<style lang="scss">([\s\S]*?)<\/style>/.exec(source)?.[1]
    if (style === undefined) throw new Error(`Missing component stylesheet for ${component}`)

    await page.setContent(
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<div style="position: fixed; inset-inline-start: 1rem;">' +
        '<div class="eventPopup-container" role="dialog"><button type="button">Save</button></div></div>'
    )
    await page.addStyleTag({ content: sass.compileString(style).css })

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toBeInViewport({ ratio: 1 })
  })
}
