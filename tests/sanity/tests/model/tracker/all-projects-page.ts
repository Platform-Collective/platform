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

  async checkColumnWidthAfterReload (): Promise<void> {
    const project = this.page.locator('th[data-column-key="project"]')
    const createdBy = this.page.locator('th[data-column-key="createdBy"]')
    const settings = this.page.locator('.viewlet-settings')
    const configButton = this.page.getByTestId('btn-viewSetting')
    const createdByToggle = settings
      .locator('.menu-item')
      .filter({ has: this.page.getByText('Created by', { exact: true }) })
      .locator('label.toggle')
    await expect(project).toBeVisible()
    await expect(createdBy).toBeVisible()
    const width = await project.evaluate((element) => Math.round(element.getBoundingClientRect().width) + 16)

    try {
      await project.getByRole('separator').press('ArrowRight')
      await expect(project).toHaveCSS('width', `${width}px`)
      await configButton.click()
      await createdByToggle.click()
      await expect(createdBy).toBeHidden()
      await expect(project).toHaveCSS('width', `${width}px`)
      await this.page.reload()
      await expect(project).toHaveCSS('width', `${width}px`)
      await expect(createdBy).toBeHidden()
    } finally {
      if (!(await settings.isVisible())) await configButton.click()
      await settings.getByRole('button', { name: 'Restore defaults' }).click()
      await this.page.keyboard.press('Escape')
    }
  }

  private async selectArchiveFilter (label: 'Active' | 'Archived' | 'All'): Promise<void> {
    await this.page.locator('[data-id="project-archive-filter"]').click()
    await this.page.locator('.popup').getByRole('button', { name: label, exact: true }).click()
  }

  async showArchivedProjects (): Promise<void> {
    await this.selectArchiveFilter('Archived')
  }

  async showActiveProjects (): Promise<void> {
    await this.selectArchiveFilter('Active')
  }

  async selectMembershipFilter (filter: 'all' | 'mine' | 'not-joined'): Promise<void> {
    await this.page.getByTestId(`project-filter-${filter}`).click()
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
