import { expect, test } from '@playwright/test'
import { IssuesPage } from '../model/tracker/issues-page'
import { generateId, PlatformSetting, PlatformURI } from '../utils'
import {
  checkIssue,
  checkIssueDraft,
  createIssue,
  DEFAULT_STATUSES,
  DEFAULT_USER,
  fillIssueForm,
  navigate
} from './tracker.utils'
import { Issue, NewIssue } from '../model/tracker/types'
import { IssuesDetailsPage } from '../model/tracker/issues-details-page'

test.use({
  storageState: PlatformSetting
})
test.describe('Tracker sub-issues tests', () => {
  let issuesPage: IssuesPage
  let issuesDetailsPage: IssuesDetailsPage

  test.beforeEach(async ({ page }) => {
    issuesPage = new IssuesPage(page)
    issuesDetailsPage = new IssuesDetailsPage(page)
    await (await page.goto(`${PlatformURI}/workbench/sanity-ws`))?.finished()
  })

  test('create sub-issue', async ({ page }) => {
    const props = {
      name: `issue-${generateId(5)}`,
      description: 'description',
      status: DEFAULT_STATUSES[1],
      priority: 'Urgent',
      assignee: DEFAULT_USER
    }
    await navigate(page)
    await createIssue(page, props)
    await issuesPage.clickModelSelectorAll()
    await issuesPage.searchIssueByName(props.name)
    await issuesPage.openIssueByName(props.name)
    await checkIssue(page, props)
    props.name = `sub${props.name}`
    await issuesPage.clickOnSubIssues()
    await fillIssueForm(page, props)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await issuesPage.clickOnDraftIssue()
    await checkIssueDraft(page, props)
  })

  test('configures and resizes sub-issue columns', async ({ page }, testInfo) => {
    const desktopViewport = { width: 1920, height: 900 }
    await page.setViewportSize(desktopViewport)
    const parent = { title: 'Column layout parent ' + generateId(), description: 'Sub-issue columns fixture' }
    const child = {
      title: 'Column layout child ' + generateId() + ' with a long title that uses the available space in the panel',
      description: 'Sub-issue columns fixture',
      duedate: 'nextMonth'
    }
    await issuesPage.clickModelSelectorAll()
    await issuesPage.createNewIssue(parent)
    await issuesPage.searchIssueByName(parent.title)
    await issuesPage.openIssueByName(parent.title)
    await issuesDetailsPage.clickButtonAddSubIssue()
    await issuesPage.fillNewIssueForm(child)
    await issuesPage.clickButtonCreateIssue()

    const childLink = page.locator('a', { hasText: child.title })
    const row = page.locator('div.listGrid').filter({ has: childLink })
    const link = row.locator('a', { hasText: child.title })
    const group = page.locator('.category-container').filter({ has: row })
    await expect(link).toBeVisible()
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 960, height: 768 }
    ]) {
      await page.setViewportSize(viewport)
      if (viewport.width === 1440) {
        const cell = row.locator('.column-cell[data-column-key="subtitle"]')
        await expect.poll(async () => (await cell.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(199)
        await expect.poll(async () => link.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
        await expect(link).toHaveCSS('overflow-x', 'hidden')
        await expect(link).toHaveCSS('text-overflow', 'ellipsis')
      }
      await group.screenshot({ path: testInfo.outputPath('sub-issues-' + viewport.width + '.png') })
    }

    // The navigator and issue sidebar share the viewport with the list.
    await page.setViewportSize(desktopViewport)
    const titleHeadingSelector = '.column-header [data-column-key="subtitle"]'
    const titleHeading = group.locator(titleHeadingSelector)
    const titleCell = row.locator('.column-cell[data-column-key="subtitle"]')
    const identifier = group.locator('.column-header [data-column-key="subissue"]')
    await expect(titleHeading).toHaveText('Title')
    const titleLink = titleCell.locator('a', { hasText: child.title })
    await expect(titleLink.locator('..')).toHaveAttribute('title', child.title)
    const titleBox = await titleHeading.boundingBox()
    const cellBox = await titleCell.boundingBox()
    const titleLinkBox = await titleLink.boundingBox()
    expect(titleBox?.width).toBeCloseTo(cellBox?.width ?? 0, 0)
    expect(titleBox?.width).toBeGreaterThan(200)
    expect(titleLinkBox?.x).toBeCloseTo(titleBox?.x ?? 0, 0)

    const statusHeading = group.locator('.column-header [data-column-key="substatus"]')
    const statusIcon = row.locator('.column-cell[data-column-key="substatus"] .square-4')
    const statusHeadingBox = await statusHeading.boundingBox()
    const statusIconBox = await statusIcon.boundingBox()
    expect(statusIconBox?.x).toBeCloseTo(statusHeadingBox?.x ?? 0, 0)

    const dueCell = row.locator('.column-cell[data-column-key="subdueDate"]')
    const dueBadge = dueCell.locator('.datetime-button')
    await expect(dueBadge).toBeVisible()
    const dueCellBox = await dueCell.boundingBox()
    const dueBadgeBox = await dueBadge.boundingBox()
    if (dueCellBox === null || dueBadgeBox === null) throw new Error('Due date badge is not measurable')
    expect(dueBadgeBox.x).toBeGreaterThanOrEqual(dueCellBox.x)
    expect(dueBadgeBox.x + dueBadgeBox.width).toBeLessThanOrEqual(dueCellBox.x + dueCellBox.width + 1)

    const assigneeHeading = group.locator('.column-header [data-column-key="assignee"]')
    await expect(assigneeHeading.locator('span').first()).toBeHidden()
    await expect(group.getByRole('columnheader', { name: 'Assignee', exact: true })).toBeVisible()
    await assigneeHeading.hover()
    await expect(page.locator('.tooltip')).toHaveText('Assignee')

    const identifierSeparator = identifier.getByRole('separator')
    await expect(identifierSeparator).toBeVisible()
    const identifierBox = await identifier.boundingBox()
    const handle = await identifierSeparator.boundingBox()
    if (handle === null || identifierBox === null) throw new Error('Identifier resize handle is not visible')
    const x = handle.x + handle.width / 2
    const y = handle.y + handle.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 32, y, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => (await identifier.boundingBox())?.width).toBeCloseTo(identifierBox.width + 32, 0)
    await page.reload()
    await expect.poll(async () => (await identifier.boundingBox())?.width).toBeCloseTo(identifierBox.width + 32, 0)

    const touchHandle = await identifierSeparator.boundingBox()
    if (touchHandle === null) throw new Error('Identifier resize handle is missing after reload')
    const touchX = Math.round(touchHandle.x + touchHandle.width / 2)
    const touchY = Math.round(touchHandle.y + touchHandle.height / 2)
    const cdp = await page.context().newCDPSession(page)
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: touchX, y: touchY }]
      })
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: touchX + 24, y: touchY }]
      })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally {
      await cdp.detach()
    }
    await expect.poll(async () => (await identifier.boundingBox())?.width).toBeCloseTo(identifierBox.width + 56, 0)

    const settings = issuesDetailsPage.buttonAddSubIssue().locator('..').getByTestId('btn-viewSetting')
    await settings.click()
    const menu = page.locator('.viewlet-settings')
    await expect(group.locator('.column-header [data-column-key="subdueDate"]')).toBeVisible()
    await expect(menu.locator('.menu-item', { hasText: 'Due date' }).locator('input')).toBeChecked()
    await menu.locator('.menu-item', { hasText: 'Assignee' }).locator('label.toggle').click()
    await expect(group.locator('.column-header [data-column-key="assignee"]')).toHaveCount(0)
    await menu.getByText('Restore defaults', { exact: true }).click()
    await expect(group.locator('.column-header [data-column-key="assignee"]')).toBeVisible()
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 390, height: 844 })
    const compactRow = page.locator('.listGrid.compact-columns').filter({ has: childLink })
    const compactGroup = page.locator('.category-container.column-layout').filter({ has: compactRow })
    const compactHeading = compactGroup.locator(titleHeadingSelector)
    await expect(compactGroup.locator(compactRow).locator(childLink)).toBeVisible()
    await expect(compactHeading).toBeVisible()
    const compactRowBox = await compactRow.boundingBox()
    const compactGroupBox = await compactGroup.boundingBox()
    expect(compactRowBox?.width).toBeLessThanOrEqual((compactGroupBox?.width ?? 0) + 1)
    await expect(compactHeading.getByRole('separator')).toHaveCount(0)
    const more = compactGroup.locator(compactRow).getByRole('button', { name: 'Show more', exact: true })
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(compactGroup.locator(compactRow).locator('.compact-panel')).toBeVisible()
  })

  test('Edit a sub-issue', async () => {
    const newIssue: NewIssue = {
      title: `Issue for the sub-issue-${generateId()}`,
      description: 'Description Issue for the sub-issue'
    }
    const newSubIssue: NewIssue = {
      title: `New Sub-Issue with parameter-${generateId()}`,
      description: 'New Description Sub-Issue with parameter'
    }
    const editSubIssue: Issue = {
      status: 'In Progress',
      priority: 'Urgent',
      assignee: 'Appleseed John',
      createLabel: true,
      labels: `EDIT-SUB-ISSUE-${generateId()}`,
      component: 'No component',
      estimation: '8',
      milestone: 'No Milestone',
      duedate: 'today',
      filePath: 'cat.jpeg'
    }

    await issuesPage.clickModelSelectorAll()
    await issuesPage.createNewIssue(newIssue)
    await issuesPage.searchIssueByName(newIssue.title)
    await issuesPage.openIssueByName(newIssue.title)
    await issuesDetailsPage.clickButtonAddSubIssue()

    await issuesPage.fillNewIssueForm(newSubIssue)
    await issuesPage.clickButtonCreateIssue()
    await issuesDetailsPage.openSubIssueByName(newSubIssue.title)

    await issuesDetailsPage.waitDetailsOpened(newSubIssue.title)
    await issuesDetailsPage.editIssue(editSubIssue)
    await issuesDetailsPage.checkIssue({
      ...newSubIssue,
      ...editSubIssue,
      parentIssue: newIssue.title
    })
  })

  test('Delete a sub-issue', async ({ page }) => {
    const deleteIssue: NewIssue = {
      title: `Issue for the delete sub-issue-${generateId()}`,
      description: 'Description Issue for the delete sub-issue'
    }
    const deleteSubIssue: NewIssue = {
      title: `Delete Sub-Issue with parameter-${generateId()}`,
      description: 'Delete Description Sub-Issue with parameter'
    }
    await issuesPage.clickModelSelectorAll()
    await issuesPage.createNewIssue(deleteIssue)
    await issuesPage.searchIssueByName(deleteIssue.title)
    await issuesPage.openIssueByName(deleteIssue.title)
    await issuesDetailsPage.clickButtonAddSubIssue()

    await issuesPage.fillNewIssueForm(deleteSubIssue)
    await issuesPage.clickButtonCreateIssue()
    await issuesDetailsPage.openSubIssueByName(deleteSubIssue.title)

    await issuesDetailsPage.waitDetailsOpened(deleteSubIssue.title)
    await issuesDetailsPage.checkIssue({
      ...deleteSubIssue,
      parentIssue: deleteIssue.title
    })

    await issuesDetailsPage.moreActionOnIssue('Delete')
    await issuesDetailsPage.pressYesForPopup(page)

    await issuesPage.searchIssueByName(deleteSubIssue.title)
    await issuesPage.checkIssueNotExist(deleteSubIssue.title)
  })

  test('Create sub-issue from template', async ({ page }) => {
    const parentIssue: NewIssue = {
      title: `Parent issue for the Create sub-issue from template-${generateId()}`,
      description: 'Create sub-issue from template'
    }
    const subIssue: NewIssue = {
      title: `Create sub-issue from template-${generateId()}`,
      description: 'Create sub-issue from template'
    }
    const templateName = 'New Issue'
    await issuesPage.clickModelSelectorAll()
    await issuesPage.createNewIssue(parentIssue)
    await issuesPage.searchIssueByName(parentIssue.title)
    await issuesPage.openIssueByName(parentIssue.title)
    await issuesDetailsPage.moreActionOnIssue('Add sub-issue...')
    await issuesPage.selectTemplate(templateName)
    await expect(issuesPage.buttonPopupCreateNewIssueTemplate()).toHaveText(templateName)
    await issuesPage.fillNewIssueForm(subIssue)
    await issuesPage.clickButtonCreateIssue()

    await issuesDetailsPage.openSubIssueByName(subIssue.title)
    await issuesDetailsPage.waitDetailsOpened(subIssue.title)
    await issuesDetailsPage.checkIssue({
      ...subIssue,
      parentIssue: parentIssue.title
    })
  })

  test('Sub-issues move with parent issue', async ({ page }) => {
    const secondProjectName = 'Second Project'
    const newIssue: NewIssue = {
      title: `Issue for the sub-issue-${generateId()}`,
      description: 'Description Issue for the sub-issue'
    }
    const newSubIssue: NewIssue = {
      title: `New Sub-Issue with parameter-${generateId()}`,
      description: 'New Description Sub-Issue with parameter'
    }

    await issuesPage.clickModelSelectorAll()
    await issuesPage.createNewIssue(newIssue)
    await issuesPage.searchIssueByName(newIssue.title)
    await issuesPage.openIssueByName(newIssue.title)
    await issuesDetailsPage.clickButtonAddSubIssue()

    await issuesPage.fillNewIssueForm(newSubIssue)
    await issuesPage.clickButtonCreateIssue()

    await issuesDetailsPage.moreActionOnIssue('Move to project')
    await issuesDetailsPage.fillMoveIssuesModal(secondProjectName)
    await page.waitForTimeout(1500)
    await issuesDetailsPage.openSubIssueByName(newSubIssue.title)
    await expect(issuesDetailsPage.textIdentifier()).toHaveText(/SECON-\d+/)
  })
})
