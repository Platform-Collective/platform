// SPDX-License-Identifier: EPL-2.0

import { expect, test } from '@playwright/test'
import { IssuesPage } from '../model/tracker/issues-page'
import { NewProjectPage } from '../model/tracker/new-project-page'
import { TrackerNavigationMenuPage } from '../model/tracker/tracker-navigation-menu-page'
import { PlatformSetting, PlatformURI } from '../utils'
import { generateProjectId } from './tracker.utils'

test.use({ storageState: PlatformSetting })

test('remembers issue filters between views and browser profiles', async ({ page, browser }) => {
  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker`)
  const navigator = new TrackerNavigationMenuPage(page)
  const showMenu = page.locator('button[id$=":ShowMenu"]')
  await expect(navigator.allProjects().or(showMenu)).toBeVisible()
  if (await showMenu.isVisible()) await showMenu.click()
  const projectPage = new NewProjectPage(page)
  const issues = new IssuesPage(page)

  const first = generateProjectId()
  const second = generateProjectId()
  const firstTitle = 'first project draft'
  const secondTitle = 'second project draft'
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
  await issues.selectFilter('Title', firstTitle)
  await page.keyboard.press('Escape')
  await issues.checkFilter('Title', 'contains', firstTitle)

  await navigator.openIssuesForProject(`Filter draft ${second}`)
  await expect(issues.buttonFilter()).toBeEnabled()
  await issues.selectFilter('Title', secondTitle)
  await page.keyboard.press('Escape')
  await issues.checkFilter('Title', 'contains', secondTitle)

  await navigator.openIssuesForProject(`Filter draft ${first}`)
  await issues.checkFilter('Title', 'contains', firstTitle)
  await issues.clickModalSelectorActive()
  await expect(issues.buttonFilter()).toBeEnabled()
  await expect(issues.buttonClearFilers()).toBeHidden()
  await issues.clickModelSelectorAll()
  await issues.checkFilter('Title', 'contains', firstTitle)

  const profile = await browser.newContext({ storageState: PlatformSetting })
  try {
    const secondPage = await profile.newPage()
    const secondIssues = new IssuesPage(secondPage)
    await secondPage.goto(projectUrl)
    await secondIssues.checkFilter('Title', 'contains', firstTitle)
    await secondIssues.buttonClearFilers().click()
    await expect(secondIssues.buttonClearFilers()).toBeHidden()
    await new IssuesPage(secondPage).linkSidebarMyIssue().click()
    await new TrackerNavigationMenuPage(secondPage).openIssuesForProject(`Filter draft ${first}`)
    await expect(secondIssues.buttonFilter()).toBeEnabled()
    await secondPage.reload()
    await expect(secondIssues.buttonFilter()).toBeEnabled()
    await expect(secondIssues.buttonClearFilers()).toBeHidden()
  } finally {
    await profile.close()
  }

  await navigator.openIssuesForProject(`Filter draft ${second}`)
  await issues.checkFilter('Title', 'contains', secondTitle)
  await navigator.openIssuesForProject(`Filter draft ${first}`)
  await expect(issues.buttonFilter()).toBeEnabled()
  await expect(issues.buttonClearFilers()).toBeHidden()
})

test('shows All for status filters from Active and Backlog and keeps their drafts separate', async ({ page }) => {
  await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker`)
  const navigator = new TrackerNavigationMenuPage(page)
  const showMenu = page.locator('button[id$=":ShowMenu"]')
  await expect(navigator.allProjects().or(showMenu)).toBeVisible()
  if (await showMenu.isVisible()) await showMenu.click()
  const projectPage = new NewProjectPage(page)
  const issues = new IssuesPage(page)
  const id = generateProjectId()
  const name = `Status filter draft ${id}`
  await navigator.pressCreateProjectButton()
  await projectPage.inputTitle().fill(name)
  await projectPage.inputIdentifier().fill(id)
  await projectPage.buttonMakePrivate().click()
  await projectPage.buttonCreateProject().click()
  await navigator.checkProjectExist(name)
  if (!(await navigator.issuesLinkForProject(name).isVisible())) await navigator.openProject(name)
  await navigator.openIssuesForProject(name)

  const allMode = issues.modelSelectorAll().getByRole('radio')
  const activeMode = issues.modelSelectorActive().getByRole('radio')
  const backlogMode = issues.modelSelectorBacklog().getByRole('radio')
  const activeTitle = `Active issue ${id}`
  const backlogTitle = `Backlog issue ${id}`
  await expect(allMode).toBeChecked()
  await issues.createNewIssue({ title: activeTitle, description: '', status: 'In Progress' }, true)
  await issues.createNewIssue({ title: backlogTitle, description: '', status: 'Backlog' }, true)
  await issues.selectFilter('Title', id)
  await page.keyboard.press('Escape')

  for (const [mode, radio, status, match, excluded] of [
    [issues.modelSelectorActive(), activeMode, 'Backlog', backlogTitle, activeTitle],
    [issues.modelSelectorBacklog(), backlogMode, 'In Progress', activeTitle, backlogTitle]
  ] as const) {
    await mode.click()
    await expect(radio).toBeChecked()
    await expect(issues.buttonFilter()).toBeEnabled()
    await expect(issues.buttonClearFilers()).toBeHidden()
    const modeUrl = page.url()

    await issues.selectFilter('Status', status)
    await page.keyboard.press('Escape')
    await expect(allMode).toBeChecked()
    await expect(allMode).toBeDisabled()
    await issues.checkFilter('Status', 'is')
    await issues.checkFilteredIssueExist(match)
    await issues.checkFilteredIssueNotExist(excluded)

    // Leave immediately after editing. Returning to the originating mode restores its Status draft.
    await issues.clickLinkSidebarMyIssue()
    await page.goto(modeUrl)
    await issues.checkFilter('Status', 'is')
    await expect(allMode).toBeChecked()
    await issues.buttonClearFilers().click()
    await expect(radio).toBeChecked()
    await expect(issues.buttonClearFilers()).toBeHidden()

    await issues.clickModelSelectorAll()
    await issues.checkFilter('Title', 'contains', id)
  }
})
