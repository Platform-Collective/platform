// SPDX-License-Identifier: EPL-2.0

import { expect, test } from '@playwright/test'
import { IssuesDetailsPage } from '../model/tracker/issues-details-page'
import { IssuesPage } from '../model/tracker/issues-page'
import { NewProjectPage } from '../model/tracker/new-project-page'
import { TrackerNavigationMenuPage } from '../model/tracker/tracker-navigation-menu-page'
import { PlatformSetting, PlatformURI } from '../utils'
import { generateProjectId } from './tracker.utils'

test.use({ storageState: PlatformSetting, locale: 'en-US', viewport: { width: 1440, height: 900 } })

test('shows priority and estimate history in the issue editor', async ({ page }) => {
  const identifier = generateProjectId()
  const project = `Field history ${identifier}`
  const title = `Issue ${identifier}`
  const navigation = new TrackerNavigationMenuPage(page)
  const issues = new IssuesPage(page)
  const details = new IssuesDetailsPage(page)
  const newProject = new NewProjectPage(page)

  const projectLinks = page.locator('a[href$="/components"]')
  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker/tracker%3Aproject%3ADefaultProject/issues`)
  await expect(projectLinks.first()).toBeVisible()
  const originalProjects = await projectLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')))

  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker/all-projects`)
  await navigation.pressCreateProjectButton()
  await expect(newProject.popupHeader()).toBeVisible()
  await newProject.inputTitle().fill(project)
  await newProject.inputIdentifier().fill(identifier)
  await newProject.inputDescription().fill('Issue field history fixture')
  await newProject.buttonMakePrivate().click()
  await newProject.buttonCreateProject().click()
  await page.getByRole('link', { name: project, exact: true }).click()
  await issues.createNewIssue({ title, description: 'History fixture', priority: 'High', estimation: '2' })
  await issues.openIssueByName(title)
  await details.editIssue({ priority: 'Urgent', estimation: '3' })

  const history = page.locator('[data-id="issue-field-history"]')
  await expect(history).toBeVisible()
  await history.getByText('Field history', { exact: true }).click()
  const events = history.getByRole('listitem')
  await expect(events.filter({ hasText: /Priority\s*:\s*Urgent/ })).toHaveCount(1)
  await expect(events.filter({ hasText: /Estimation\s*:\s*3/ })).toHaveCount(1)
  await expect
    .poll(async () => await projectLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
    .toEqual(originalProjects)
})
