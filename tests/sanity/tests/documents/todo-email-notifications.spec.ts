//
// Copyright © 2026 Platform Collective.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  MailpitURL,
  createAccount,
  createAccountAndWorkspace,
  generateId,
  generateTestData,
  generateUser,
  getInviteLink,
  getSecondPageByInvite
} from '../utils'
import { Mailpit } from '../model/mailpit'
import { SignUpData } from '../model/common-types'
import { NewDocument, NewTeamspace } from '../model/documents/types'
import { LeftSideMenuPage } from '../model/left-side-menu-page'
import { DocumentsPage } from '../model/documents/documents-page'
import { DocumentContentPage } from '../model/documents/document-content-page'
import { InboxPage } from '../model/inbox.ts/inbox-page'

// Email notifications go from the transactor through the mail service to Mailpit
// (see the mail contour in tests/docker-compose.yaml).
test.describe('Action item email notifications', () => {
  test.skip(MailpitURL === undefined || MailpitURL === '', 'MAILPIT_URL must be set')

  let mailpit: Mailpit
  let sessions: Disposable[] = []
  let testDocument: NewDocument
  let documentContentPage: DocumentContentPage

  function generateMailUser (): SignUpData {
    // A unique, deliverable address so Mailpit searches only see this test's emails
    return { ...generateUser(), email: `todo-${generateId()}@huly.local` }
  }

  function personName (user: SignUpData): string {
    return `${user.lastName} ${user.firstName}`
  }

  async function joinWorkspace (
    browser: Browser,
    ownerPage: Page,
    request: Parameters<typeof createAccount>[0],
    user: SignUpData
  ): Promise<Page> {
    await createAccount(request, user)
    const linkText = await getInviteLink(ownerPage)
    const session = await getSecondPageByInvite(browser, linkText, user)
    sessions.push(session)
    return session.page
  }

  async function addToDos (items: string[]): Promise<void> {
    let content = ''
    for (let i = 0; i < items.length; i++) {
      content = await documentContentPage.addContentToTheNewLine(`${i === 0 ? '[] ' : ''}${items[i]}`)
    }
    await documentContentPage.checkContent(content)
  }

  function isActionItemEmail (todoTitle: string) {
    return (message: { Subject?: string, Text?: string, HTML?: string }): boolean =>
      (message.Subject ?? '').includes('Action Item') &&
      `${message.Text ?? ''}\n${message.HTML ?? ''}`.includes(todoTitle)
  }

  test.beforeEach(async ({ page, request }) => {
    mailpit = new Mailpit(request, MailpitURL as string)
    const leftSideMenuPage = new LeftSideMenuPage(page)
    const documentsPage = new DocumentsPage(page)
    documentContentPage = new DocumentContentPage(page)

    const testTeamspace: NewTeamspace = {
      title: `Teamspace-${generateId()}`,
      description: 'Teamspace description',
      autoJoin: true
    }
    testDocument = {
      title: `Document-${generateId()}`,
      space: testTeamspace.title
    }

    await createAccountAndWorkspace(page, request, generateTestData())
    await leftSideMenuPage.clickDocuments()
    await documentsPage.createNewTeamspace(testTeamspace)
    await documentsPage.clickOnButtonCreateDocument()
    await documentsPage.createDocument(testDocument)
    await documentsPage.openDocument(testDocument.title)
    await documentContentPage.checkDocumentTitle(testDocument.title)
  })

  test.afterEach(() => {
    for (const session of sessions) session[Symbol.dispose]()
    sessions = []
  })

  test('assignee receives one email when an action item is assigned', async ({ page, request, browser }) => {
    const assignee = generateMailUser()
    await joinWorkspace(browser, page, request, assignee)

    const todo = `Prepare report ${generateId()}`
    await addToDos([todo])

    const known = await mailpit.messageIds(assignee.email)
    await documentContentPage.assignToDo(personName(assignee), todo)

    const message = await mailpit.waitForMessage(assignee.email, known, isActionItemEmail(todo))
    expect(message.Subject).toContain('Action Item')

    // No duplicates for a single assignment
    const afterFirst = await mailpit.messageIds(assignee.email)
    expect(afterFirst.size - known.size).toBe(1)
    await mailpit.expectNoNewMessages(assignee.email, afterFirst)
  })

  test('new assignee receives an email when an action item is reassigned', async ({ page, request, browser }) => {
    const first = generateMailUser()
    const second = generateMailUser()
    await joinWorkspace(browser, page, request, first)
    await joinWorkspace(browser, page, request, second)

    const todo = `Review contract ${generateId()}`
    await addToDos([todo])

    const knownFirst = await mailpit.messageIds(first.email)
    await documentContentPage.assignToDo(personName(first), todo)
    await mailpit.waitForMessage(first.email, knownFirst, isActionItemEmail(todo))

    const knownSecond = await mailpit.messageIds(second.email)
    await documentContentPage.assignToDo(personName(second), todo)
    await mailpit.waitForMessage(second.email, knownSecond, isActionItemEmail(todo))
  })

  test('author gets an inbox item but no email for an action item assigned to themselves', async ({
    page,
    request,
    browser
  }) => {
    const author = generateMailUser()
    const other = generateMailUser()
    const authorPage = await joinWorkspace(browser, page, request, author)
    await joinWorkspace(browser, page, request, other)

    const selfTodo = `Self task ${generateId()}`
    const otherTodo = `Delegated task ${generateId()}`
    await addToDos([selfTodo, otherTodo])

    const authorDocuments = new DocumentsPage(authorPage)
    const authorContent = new DocumentContentPage(authorPage)
    await new LeftSideMenuPage(authorPage).clickDocuments()
    await authorDocuments.openTeamspace(testDocument.space)
    await authorDocuments.openDocument(testDocument.title)
    await authorContent.checkDocumentTitle(testDocument.title)

    const knownAuthor = await mailpit.messageIds(author.email)
    const knownOther = await mailpit.messageIds(other.email)
    await authorContent.assignToDo(personName(author), selfTodo)
    await authorContent.assignToDo(personName(other), otherTodo)

    // The delegated item proves notifications from this author were processed
    await mailpit.waitForMessage(other.email, knownOther, isActionItemEmail(otherTodo))
    await mailpit.expectNoNewMessages(author.email, knownAuthor)

    // The inbox item for a self-assigned action item is kept
    await new LeftSideMenuPage(authorPage).clickNotification()
    await expect(new InboxPage(authorPage).toDoName().filter({ hasText: selfTodo })).toBeVisible()
  })
})
