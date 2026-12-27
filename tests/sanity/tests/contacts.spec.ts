import { expect, test } from '@playwright/test'
import { fillSearch, generateId, PlatformSetting, PlatformURI } from './utils'
import { ContractPage, ButtonAction } from './model/contacts/contract-page'

test.use({
  storageState: PlatformSetting
})

test.describe('contact tests', () => {
  let contractPage: ContractPage
  let first: string
  let last: string
  let mail: string
  let orgName: string
  test.beforeEach(async ({ page }) => {
    first = 'Elton-' + generateId(5)
    last = 'John-' + generateId(5)
    mail = 'eltonjohn@' + generateId(5)
    orgName = 'Company' + generateId(5)
    contractPage = new ContractPage(page)
    await (await page.goto(`${PlatformURI}/workbench/sanity-ws`))?.finished()
  })

  test('create-contact', async () => {
    await contractPage.clickAppContact()
    await contractPage.clickEmployeeNavElement('Person')
    await contractPage.clickEmployeeButton('Person')
    await contractPage.clickFirstNameInput()
    await contractPage.fillFirstNameInput(first)
    await contractPage.clickLastNameInput()
    await contractPage.fillLastNameInput(last)
    await contractPage.clickCreateButton()
    await contractPage.waitForFormAntiCardDetached()
    await contractPage.checkIfPersonIsCreated(first, last)
  })
  test('create-company', async () => {
    await contractPage.clickAppContact()
    await contractPage.clickCompanyTab()
    await contractPage.clickAddCompany()
    await contractPage.fillCompanyInput(orgName)
    await contractPage.clickCreateCompany()
    await contractPage.waitForFormAntiCardDetached()
    await contractPage.checkIfTextIsVisible(orgName)
  })
  test('contact-search', async ({ page }) => {
    await contractPage.clickAppContact()
    await contractPage.clickEmployeeNavElement('Person')
    await contractPage.checkPersonMarinaIsVisible('M. Marina')
    await contractPage.checkPersonTableCount(5, true)
    await fillSearch(page, 'Marina')
    await contractPage.checkPersonTableCount(1)
    await fillSearch(page, '')
    await contractPage.checkPersonMarinaIsVisible('P. Andrey')
    await contractPage.checkPersonTableCount(3, true)
  })

  test('delete-contact', async () => {
    await contractPage.clickAppContact()
    await contractPage.clickEmployeeNavElement('Person')
    await contractPage.clickEmployeeButton('Person')
    await contractPage.clickFirstNameInput()
    await contractPage.fillFirstNameInput(first)
    await contractPage.clickLastNameInput()
    await contractPage.fillLastNameInput(last)
    await contractPage.clickCreateButton()
    await contractPage.waitForFormAntiCardDetached()
    await contractPage.checkIfPersonIsDeleted(first, last, 1)
    await contractPage.personRightClickOption(first, last, ButtonAction.Delete)
    await contractPage.clickSubmitButton()
    await contractPage.checkIfPersonIsDeleted(first, last, 0)
  })

  test('kick-and-delete-employee', async ({ page }) => {
    await contractPage.clickAppContact()
    // Create employee
    await contractPage.clickEmployeeNavElement('Employee')
    await contractPage.clickEmployeeButton('Employee')
    await contractPage.clickFirstNameInput()
    await contractPage.fillFirstNameInput(first)
    await contractPage.clickLastNameInput()
    await contractPage.fillLastNameInput(last)
    await contractPage.clickEmailInput()
    await contractPage.fillEmailInput(mail)
    await contractPage.clickCreateButton()
    await contractPage.waitForFormAntiCardDetached()
    const mailWarning = page.locator('.msgbox-container')
    await expect(mailWarning.getByText('Invitation not sent', { exact: true })).toBeVisible()
    await expect(mailWarning.locator('.message')).toHaveText(
      'The person was added, but the invitation email could not be sent.'
    )
    await expect(mailWarning.getByRole('button')).toHaveCount(1)
    await mailWarning.getByRole('button', { name: 'Ok', exact: true }).click()
    await contractPage.kickEmployee(first, last)
    // After kick, employee is inactive and hidden by default. Toggle off to see it.
    await contractPage.toggleHideInactive()
    await contractPage.expectKickEmployeeShowsInactiveStatus(first, last)
  })

  test('add new application', async ({ page }) => {
    await contractPage.clickAppContact()
    await contractPage.clickEmployeeNavElement('Person')
    await contractPage.clickEmployeeButton('Person')
    await contractPage.clickFirstNameInput()
    await contractPage.fillFirstNameInput(first)
    await contractPage.clickLastNameInput()
    await contractPage.fillLastNameInput(last)
    await contractPage.clickCreateButton()
    await contractPage.waitForFormAntiCardDetached()
    await contractPage.checkIfPersonIsDeleted(first, last, 1)
    await contractPage.personRightClickOption(first, last, ButtonAction.NewApplication)
    await contractPage.addNewApplication('Test Application', 'CR Chen Rosamund')
    await page.waitForTimeout(1000)
    await contractPage.clickOnEmployee(first, last)
    await contractPage.checkStateApplication('HR Interview')
  })
})
