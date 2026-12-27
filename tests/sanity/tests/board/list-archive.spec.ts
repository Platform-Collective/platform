// SPDX-License-Identifier: EPL-2.0
import { connect, NodeWebSocketFactory } from '@hcengineering/api-client'
import core, { type Class, type Ref } from '@hcengineering/core'
import task, { type Project, type ProjectTypeDescriptor } from '@hcengineering/task'
import { expect, test } from '@playwright/test'
import { workbenchReady } from '../mobile/fixtures'
import { generateId, PlatformSetting, PlatformURI, PlatformUser, PlatformWs } from '../utils'

const BOARD_CLASS = 'board:class:Board' as Ref<Class<Project>>
const BOARD_TYPE = 'board:descriptors:BoardType' as Ref<ProjectTypeDescriptor>

test.use({ storageState: PlatformSetting })

for (const [width, height] of [
  [1280, 720],
  [1440, 900],
  [768, 900],
  [390, 844]
]) {
  for (const theme of ['light', 'dark']) {
    test(`Open and restore a board list from its archive at ${width} px in ${theme} mode`, async ({ page }, info) => {
      await page.setViewportSize({ width, height })
      await page.addInitScript((theme) => {
        localStorage.setItem('theme', 'theme-' + theme)
      }, theme)

      const client = await connect(PlatformURI, {
        email: PlatformUser,
        password: '1234',
        workspace: PlatformWs,
        socketFactory: NodeWebSocketFactory
      })
      try {
        const { uuid } = await client.getAccount()
        const types = await client.findAll(task.class.ProjectType, { descriptor: BOARD_TYPE })
        const type = types.find(({ statuses }) => statuses.length > 0)
        if (type === undefined) throw new Error('Missing board type with lists')
        const boardId = await client.createDoc(BOARD_CLASS, core.space.Space, {
          name: `Archive board ${generateId()}`,
          description: '',
          private: true,
          archived: false,
          members: [uuid],
          owners: [uuid],
          type: type._id
        })

        try {
          const boardUrl = new URL(`/workbench/${PlatformWs}/board/${boardId}`, PlatformURI)
          await page.goto(boardUrl.href)
          await workbenchReady(page)
          await expect(page.locator(`.theme-${theme}`).first()).toBeVisible()

          const title = 'Archive acceptance card'
          const column = page.locator('.kanban-content > .panel-container').first()
          await column.getByRole('button', { name: 'Add a card', exact: true }).click()
          await page.getByPlaceholder('Enter a title for this card...').fill(title)
          await page.getByRole('button', { name: 'Add card', exact: true }).click()
          const boardCard = page.locator('.kanban-content').getByText(title, { exact: true })
          await expect(boardCard).toBeVisible()

          await column.locator('.h-16').getByRole('button').click()
          const archive = page.getByRole('button', { name: 'Archive', exact: true })
          await archive.click()
          await expect(page.getByText(/This list contains 1 card/)).toBeVisible()
          await archive.click()
          await expect(boardCard).toBeHidden()

          const shortcut = page.getByRole('button', { name: 'Archived lists', exact: true })
          await expect(shortcut).toBeVisible()
          await page.screenshot({ path: info.outputPath('board-archive-entry.png') })
          await shortcut.click({ timeout: 8000 })
          await expect(page.getByText('Cards: 1', { exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Show cards', exact: true }).click()

          const cardLink = page.getByRole('link', { name: title, exact: true })
          await expect(cardLink).toBeVisible()
          await page.screenshot({ path: info.outputPath('board-archive-list.png') })
          await expect(cardLink).toHaveAttribute('href', /^#.+/)
          const cardUrl = new URL((await cardLink.getAttribute('href')) ?? '', page.url())
          await cardLink.click()
          await expect(page).toHaveURL(cardUrl.href)
          const editorSection = page
            .locator('.popupPanel .antiSection-header__title')
            .filter({ hasText: /^Description$/ })
          await expect(editorSection).toBeVisible()
          await page.screenshot({ path: info.outputPath('board-archived-card.png') })

          await page.goto(boardUrl.href)
          await shortcut.click()
          await page.getByRole('button', { name: 'Send to board', exact: true }).click()
          await page.keyboard.press('Escape')
          await expect(boardCard).toBeVisible()
          await page.screenshot({ path: info.outputPath('board-restored.png') })
        } finally {
          await client.removeDoc(BOARD_CLASS, core.space.Space, boardId)
        }
      } finally {
        await client.close()
      }
    })
  }
}
