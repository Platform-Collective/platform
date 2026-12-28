// SPDX-License-Identifier: EPL-2.0

import { devices, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const tracker = resolve(__dirname, '../../../../plugins/tracker-resources')
const trackerRequire = createRequire(resolve(tracker, 'package.json'))
const sass = trackerRequire('sass') as { compileString: (source: string) => { css: string } }

test.use({ ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } })

test('sets a readable list identifier color on a custom light palette', async ({ page }) => {
  const component = await readFile(resolve(tracker, 'src/components/issues/IssuePresenter.svelte'), 'utf8')
  const style = /<style lang="scss">([\s\S]*?)<\/style>/.exec(component)?.[1]
  if (style === undefined) throw new Error('Missing issue presenter stylesheet')

  await page.setContent(
    '<div style="background: #fdf8ed; --theme-content-color: #142039; --theme-halfcontent-color: #a4a39f;">' +
      '<span class="issuePresenterRoot list"><span class="overflow-label">TASK-42</span></span></div>'
  )
  await page.addStyleTag({ content: sass.compileString(style).css })

  await expect(page.getByText('TASK-42', { exact: true })).toHaveCSS('color', 'rgb(20, 32, 57)')
})
