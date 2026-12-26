// SPDX-License-Identifier: EPL-2.0

import { getResource } from '@hcengineering/platform'
import type { IssueTemplate } from '@hcengineering/tracker'
import view from '@hcengineering/view'

import { deleteIssueTemplate } from '../delete-issue-template'
import tracker from '../plugin'

jest.mock('@hcengineering/platform', () => ({ getResource: jest.fn() }))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: { actionImpl: { Delete: 'view-delete' } } }))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    string: {
      TemplateDeleteEffect: 'delete-template',
      TemplateLinkedDeleteEffect: 'delete-linked-template'
    }
  }
}))

it('forwards a mixed selection and its linked-template warning without a DOM event', async () => {
  const ordinary = { _id: 'ordinary' } as unknown as IssueTemplate
  const linked = { _id: 'linked', relations: ['vacancy-type'] } as unknown as IssueTemplate
  const selection = [ordinary, linked]
  const remove = jest.fn()
  jest.mocked(getResource).mockResolvedValueOnce(remove)

  await deleteIssueTemplate(selection)

  expect(getResource).toHaveBeenCalledWith(view.actionImpl.Delete)
  expect(remove).toHaveBeenCalledWith(selection, undefined, { confirmation: tracker.string.TemplateLinkedDeleteEffect })
})
