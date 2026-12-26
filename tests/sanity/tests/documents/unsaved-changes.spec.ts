// SPDX-License-Identifier: EPL-2.0
import { expect, type Page, test, type WebSocketRoute } from '@playwright/test'
import { generateId, PlatformSetting, PlatformURI } from '../utils'
import { LeftSideMenuPage } from '../model/left-side-menu-page'
import { DocumentsPage } from '../model/documents/documents-page'
import { DocumentContentPage } from '../model/documents/document-content-page'

const words = 'one two three four five six seven eight nine ten'

test.use({
  storageState: PlatformSetting
})

/** Cuts only the connection of the document editor, the rest of the application stays online. */
async function controlCollaborator (page: Page): Promise<(online: boolean) => Promise<void>> {
  const response = await page.request.get(`${PlatformURI}/config.json`)
  const { COLLABORATOR_URL: collaboratorUrl } = await response.json()
  const host = new URL(collaboratorUrl).host
  const sockets = new Set<WebSocketRoute>()
  let online = true
  await page.routeWebSocket(
    (url) => url.host === host,
    async (socket) => {
      if (!online) {
        await socket.close({ code: 1001, reason: 'Connection test' })
        return
      }
      sockets.add(socket)
      socket.connectToServer()
    }
  )
  return async (value) => {
    online = value
    if (online) return
    expect(sockets.size, 'The editor has to use the routed connection').toBeGreaterThan(0)
    for (const socket of sockets) await socket.close({ code: 1001, reason: 'Connection test' })
    sockets.clear()
  }
}

test.describe('Unsaved changes in a document', () => {
  let content: DocumentContentPage
  let setOnline: (online: boolean) => Promise<void>

  test.beforeEach(async ({ page }) => {
    setOnline = await controlCollaborator(page)
    await page.goto(`${PlatformURI}/workbench/sanity-ws`)
    const title = `Unsaved changes-${generateId()}`
    const documents = new DocumentsPage(page)
    content = new DocumentContentPage(page)
    await new LeftSideMenuPage(page).clickDocuments()
    await documents.clickOnButtonCreateDocument()
    await documents.createDocument({ title, space: 'Default' })
    await documents.openDocument(title)
    await content.checkDocumentTitle(title)
    await expect(content.inputContent()).toHaveJSProperty('contentEditable', 'true')
  })

  test('text typed without a connection survives an attempt to reload', async ({ page }) => {
    test.setTimeout(180000)
    const notice = page.locator('[data-id="changes-not-saved"]')
    await setOnline(false)
    await content.inputContent().pressSequentially(words)
    await expect(notice).toBeVisible({ timeout: 15000 })

    const prompt = page.waitForEvent('dialog')
    // A cancelled reload can reject or stay pending.
    void page.reload().catch(() => {})
    const dialog = await prompt
    expect(dialog.type()).toBe('beforeunload')
    await dialog.dismiss()
    await expect(content.inputContent()).toHaveText(words)

    await setOnline(true)
    // The pause between two connection attempts grows up to 30 seconds.
    await expect(notice).toHaveCount(0, { timeout: 60000 })

    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.accept()
    })
    await page.reload()
    await expect(content.inputContent()).toHaveText(words)
    expect(dialogs).toEqual([])
  })

  test('a lost connection alone neither asks nor shows a notice', async ({ page }) => {
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      void dialog.accept()
    })
    // The browser only asks after the user interacted with the page.
    await content.inputContent().click()
    await setOnline(false)
    await page.waitForTimeout(7000)
    await expect(page.locator('[data-id="changes-not-saved"]')).toHaveCount(0)
    await page.reload()
    expect(dialogs).toEqual([])
  })
})
