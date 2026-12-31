// SPDX-License-Identifier: EPL-2.0

import { expect, test } from '@playwright/test'
import { IssuesPage } from '../model/tracker/issues-page'
import { NewProjectPage } from '../model/tracker/new-project-page'
import { TrackerNavigationMenuPage } from '../model/tracker/tracker-navigation-menu-page'
import { generateId, PlatformSetting, PlatformURI } from '../utils'
import { generateProjectId } from './tracker.utils'

test.use({
  storageState: PlatformSetting
})

test.describe('Tracker assignment requirements', () => {
  let issuesPage: IssuesPage
  let newProjectPage: NewProjectPage
  let trackerNavigationMenuPage: TrackerNavigationMenuPage

  test.beforeEach(async ({ page }) => {
    issuesPage = new IssuesPage(page)
    newProjectPage = new NewProjectPage(page)
    trackerNavigationMenuPage = new TrackerNavigationMenuPage(page)
    await (await page.goto(`${PlatformURI}/workbench/sanity-ws`))?.finished()
  })

  test('Default project without field requirements allows an unassigned issue', async ({ page }) => {
    const title = `Unassigned default project issue-${generateId()}`

    await trackerNavigationMenuPage.openIssuesForProject('Default')
    await issuesPage.buttonCreateNewIssue().click()
    await issuesPage.fillNewIssueForm({ title, description: '', projectName: 'Default' })

    const newIssueForm = page.locator('form[id="tracker:string:NewIssue"]')
    const createIssueButton = newIssueForm.getByRole('button', { name: 'Create issue', exact: true })
    await expect(createIssueButton).toBeEnabled()
    await createIssueButton.click()
    await expect(newIssueForm).toBeHidden()

    await issuesPage.searchIssueByName(title)
    await expect(issuesPage.issueAnchorByName(title)).toBeVisible()
  })

  test('Require assignee blocks unassigned issues until an assignee is selected', async ({ page }) => {
    const projectId = generateProjectId()
    const projectName = `RequireAssignee-${projectId}`
    const title = `Assigned required project issue-${generateId()}`

    await trackerNavigationMenuPage.pressCreateProjectButton()
    await newProjectPage.inputTitle().fill(projectName)
    await newProjectPage.inputIdentifier().fill(projectId)
    await newProjectPage.inputDescription().fill('Requires an assignee for new issues')

    const newProjectForm = page.locator('form[id="tracker:string:NewProject"]')
    const requireAssigneeToggle = newProjectForm.getByRole('checkbox', { name: 'Require assignee', exact: true })
    await expect(requireAssigneeToggle).not.toBeChecked()
    await requireAssigneeToggle.press('Space')
    await expect(requireAssigneeToggle).toBeChecked()
    await newProjectPage.buttonCreateProject().click()
    await trackerNavigationMenuPage.checkProjectExist(projectName)

    await trackerNavigationMenuPage.openIssuesForProject(projectName)
    await issuesPage.buttonCreateNewIssue().click()
    await issuesPage.fillNewIssueForm({ title, description: '', projectName })

    const newIssueForm = page.locator('form[id="tracker:string:NewIssue"]')
    const createIssueButton = newIssueForm.getByRole('button', { name: 'Create issue', exact: true })
    const missingAssignee = issuesPage.assigneeEditor().getByTestId('missing-assignee')
    await expect(missingAssignee).toBeVisible()
    await expect(createIssueButton).toBeDisabled()

    await issuesPage.buttonPopupCreateNewIssueAssignee().click()
    await issuesPage.selectAssignee(page, 'Appleseed John')
    await expect(missingAssignee).toBeHidden()
    await expect(createIssueButton).toBeEnabled()
    await createIssueButton.click()
    await expect(newIssueForm).toBeHidden()

    await issuesPage.searchIssueByName(title)
    await expect(issuesPage.issueAnchorByName(title)).toBeVisible()
  })
})
