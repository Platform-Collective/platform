import { expect, type Locator } from '@playwright/test'
import { CommonTrackerPage } from './common-tracker-page'

export class AllProjectsPage extends CommonTrackerPage {
  projectTitleCells = (): Locator => this.page.getByTestId('project-overview-name')

  async checkProjectExistInTable (projectName: string): Promise<void> {
    await expect(this.projectTitleCells().filter({ hasText: projectName })).toBeVisible()
  }

  async checkProjectNotExistInTable (projectName: string): Promise<void> {
    await expect(this.projectTitleCells().filter({ hasText: projectName })).toBeHidden()
  }

  private projectRow (title: string): Locator {
    return this.page.getByTestId('project-overview-row').filter({
      has: this.projectTitleCells().filter({ hasText: title })
    })
  }

  async searchForProject (search: string): Promise<void> {
    const input = this.page.getByPlaceholder('Search projects …')
    await input.fill(search)
    await input.press('Enter')
  }

  async checkCompactProjectCard (title: string): Promise<void> {
    await expect(this.projectRow(title)).toBeVisible()
    await expect(this.page.getByRole('table', { name: 'All projects' })).toBeHidden()
    await expect(this.page.locator('[data-id="btn-viewOptions"]')).toBeVisible()
  }

  async showArchivedProjects (): Promise<void> {
    await this.page.locator('[data-id="project-filter-archived"]').click()
  }

  async showActiveProjects (): Promise<void> {
    await this.page.locator('[data-id="project-filter-all"]').click()
  }

  async joinProject (title: string): Promise<void> {
    await this.projectRow(title).getByRole('button', { name: 'Join', exact: true }).click()
  }

  async unarchiveProject (title: string): Promise<void> {
    await this.projectRow(title).click({ button: 'right' })
    await this.page.locator('.popup button:has-text("Unarchive")').click()
    await this.page.locator('.popup button:has-text("Ok")').click()
  }

  async checkProjecInTableIsNotArchived (title: string): Promise<void> {
    await this.projectTitleCells().filter({ hasText: title }).filter({ hasNotText: '(archived)' }).waitFor()
  }
}
