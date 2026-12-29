// SPDX-License-Identifier: EPL-2.0

import { devices, expect, test } from '@playwright/test'
import { IssuesDetailsPage } from '../model/tracker/issues-details-page'
import { IssuesPage } from '../model/tracker/issues-page'
import { NewProjectPage } from '../model/tracker/new-project-page'
import { TrackerNavigationMenuPage } from '../model/tracker/tracker-navigation-menu-page'
import { PlatformSetting, PlatformURI } from '../utils'
import { generateProjectId } from './tracker.utils'

test.use({ storageState: PlatformSetting, locale: 'en-US', viewport: { width: 1440, height: 900 } })

test('collapse, expand and expose change groups on desktop and a mobile browser', async ({ browser, page }) => {
  const identifier = generateProjectId()
  const project = `Activity groups ${identifier}`
  const title = `Track revisions ${identifier}`
  const comment = `Comment ${identifier}`
  const navigator = new TrackerNavigationMenuPage(page)
  const issues = new IssuesPage(page)
  const details = new IssuesDetailsPage(page)
  const projectLinks = page.locator('a[href$="/components"]')
  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker/tracker%3Aproject%3ADefaultProject/issues`)
  await expect(projectLinks.first()).toBeVisible()
  const originalProjects = await projectLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker/all-projects`)
  await navigator.pressCreateProjectButton()
  const newProject = new NewProjectPage(page)
  await expect(newProject.popupHeader()).toBeVisible()
  await newProject.inputTitle().fill(project)
  await newProject.inputIdentifier().fill(identifier)
  await newProject.inputDescription().fill('Activity change groups')
  await newProject.buttonMakePrivate().click()
  await newProject.buttonCreateProject().click()
  await page.getByRole('link', { name: project, exact: true }).click()
  await issues.createNewIssue({ title, description: 'Issue activity', priority: 'High', estimation: '2' })
  await issues.openIssueByName(title)
  await details.editIssue({ priority: 'Urgent', estimation: '3' })
  await details.addComment(comment)
  await details.editIssue({ priority: 'Low', estimation: '4' })

  const toggles = page.locator('[data-id="activity-change-run-toggle"]')
  const global = page.locator('[data-id="activity-toggle-all-changes"]')
  await expect(toggles).toHaveCount(2)
  await expect(toggles.first()).toHaveAttribute('aria-expanded', 'false')
  await toggles.first().focus()
  await toggles.first().press('Enter')
  await expect(toggles.first()).toHaveAttribute('aria-expanded', 'true')
  await global.click()
  for (const toggle of await toggles.all()) await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await global.click()
  for (const toggle of await toggles.all()) await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await details.checkCommentExist(comment)

  await global.click()
  await expect(global).toHaveAttribute('aria-expanded', 'true')
  await page.reload()
  await expect(global).toHaveAttribute('aria-expanded', 'true')
  for (const toggle of await toggles.all()) await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await global.click()

  const mobile = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    storageState: PlatformSetting,
    locale: 'en-US'
  })
  try {
    const phone = await mobile.newPage()
    await phone.goto(page.url())
    const toggle = phone.locator('[data-id="activity-change-run-toggle"]').first()
    await expect(toggle).toBeVisible()
    await toggle.tap()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await new IssuesDetailsPage(phone).checkCommentExist(comment)

    const phoneGlobal = phone.locator('[data-id="activity-toggle-all-changes"]')
    await phoneGlobal.tap()
    await expect(phoneGlobal).toHaveAttribute('aria-expanded', 'true')
    await phone.reload()
    await expect(phoneGlobal).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await phoneGlobal.tap()
  } finally {
    await mobile.close()
  }

  await expect
    .poll(async () => await projectLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
    .toEqual(originalProjects)
})
