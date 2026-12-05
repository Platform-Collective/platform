// SPDX-License-Identifier: EPL-2.0

import { expect, test } from '@playwright/test'
import { LeftSideMenuPage } from '../model/left-side-menu-page'
import { IssuesPage } from '../model/tracker/issues-page'
import { NewProjectPage } from '../model/tracker/new-project-page'
import { TrackerNavigationMenuPage } from '../model/tracker/tracker-navigation-menu-page'
import { PlatformSetting, PlatformURI } from '../utils'
import { generateProjectId } from './tracker.utils'

test.use({ storageState: PlatformSetting })

test('remembers issue filters between views and browser profiles', async ({ page, browser }) => {
  await page.goto(`${PlatformURI}/workbench/sanity-ws`)
  await new LeftSideMenuPage(page).clickTracker()
  const navigator = new TrackerNavigationMenuPage(page)
  const projectPage = new NewProjectPage(page)
  const issues = new IssuesPage(page)

  const first = generateProjectId()
  const second = generateProjectId()
  for (const id of [first, second]) {
    await navigator.pressCreateProjectButton()
    await projectPage.inputTitle().fill(`Filter draft ${id}`)
    await projectPage.inputIdentifier().fill(id)
    await projectPage.buttonMakePrivate().click()
    await projectPage.buttonCreateProject().click()
    await navigator.checkProjectExist(`Filter draft ${id}`)
    if (!(await navigator.issuesLinkForProject(`Filter draft ${id}`).isVisible())) {
      await navigator.openProject(`Filter draft ${id}`)
    }
  }

  await navigator.openIssuesForProject(`Filter draft ${first}`)
  await expect(page).toHaveURL(/\/issues(?:[?#]|$)/)
  const projectUrl = page.url()
  await issues.selectFilter('Priority', 'Urgent')
  await page.keyboard.press('Escape')
  await issues.checkFilter('Priority', 'is', 'Urgent')

  await navigator.openIssuesForProject(`Filter draft ${second}`)
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
  await issues.selectFilter('Priority', 'Low')
  await page.keyboard.press('Escape')
  await issues.checkFilter('Priority', 'is', 'Low')

  await navigator.openIssuesForProject(`Filter draft ${first}`)
  await issues.checkFilter('Priority', 'is', 'Urgent')
  await issues.clickModalSelectorActive()
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
  await issues.clickModelSelectorAll()
  await issues.checkFilter('Priority', 'is', 'Urgent')

  const profile = await browser.newContext({ storageState: PlatformSetting })
  try {
    const secondPage = await profile.newPage()
    const secondIssues = new IssuesPage(secondPage)
    await secondPage.goto(projectUrl)
    await secondIssues.checkFilter('Priority', 'is', 'Urgent')
    await secondIssues.buttonClearFilers().click()
    await expect(secondPage.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
    await new IssuesPage(secondPage).linkSidebarMyIssue().click()
    await new TrackerNavigationMenuPage(secondPage).openIssuesForProject(`Filter draft ${first}`)
    await expect(secondPage.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
    await secondPage.reload()
    await expect(secondPage.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
  } finally {
    await profile.close()
  }

  await navigator.openIssuesForProject(`Filter draft ${second}`)
  await issues.checkFilter('Priority', 'is', 'Low')
  await navigator.openIssuesForProject(`Filter draft ${first}`)
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeEnabled()
})
