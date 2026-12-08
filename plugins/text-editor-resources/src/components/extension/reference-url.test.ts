// SPDX-License-Identifier: EPL-2.0

import { getTargetObjectFromUrl, parseReferenceUrl } from './reference'

jest.mock('../MentionList.svelte', () => ({}))
jest.mock('../node-view', () => ({}))
jest.mock('./suggestion', () => ({}))
jest.mock('@hcengineering/text', () => ({ ReferenceNode: { extend: jest.fn() } }))
jest.mock('@hcengineering/platform', () => ({
  getMetadata: (key: string) => (key === 'front-url' ? 'https://example.test' : undefined)
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { FrontUrl: 'front-url' } },
  getClient: () => ({ getModel: () => ({ findAllSync: () => [] }) })
}))
jest.mock('@hcengineering/activity', () => ({
  __esModule: true,
  default: { class: { ActivityMessage: 'activity-message' } }
}))
jest.mock('@hcengineering/contact', () => ({}))
jest.mock('@hcengineering/emoji', () => ({}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/workbench', () => ({
  __esModule: true,
  default: { metadata: { ExcludedApplications: 'excluded-apps' }, class: { Application: 'application' } }
}))
jest.mock('@hcengineering/ui', () => ({
  parseLocation: (url: URL) => ({
    path: url.pathname.slice(1).split('/'),
    query: { message: url.searchParams.get('message') ?? '' }
  })
}))

describe('editor reference URLs without URL.canParse', () => {
  const descriptor = Object.getOwnPropertyDescriptor(URL, 'canParse')

  beforeEach(() => {
    Object.defineProperty(URL, 'canParse', { configurable: true, value: undefined })
  })

  afterEach(() => {
    if (descriptor === undefined) {
      Reflect.deleteProperty(URL, 'canParse')
    } else {
      Object.defineProperty(URL, 'canParse', descriptor)
    }
  })

  it('reads the stored object reference and its label', () => {
    expect(parseReferenceUrl('ref://?_id=issue-1&_class=issue&label=Issue%201')).toEqual({
      id: 'issue-1',
      objectclass: 'issue',
      label: 'Issue 1'
    })
    expect(parseReferenceUrl('ref://[invalid')).toBeUndefined()
    expect(parseReferenceUrl('ref://?_id=issue-1')).toBeUndefined()
  })

  it('resolves a same-origin message link and ignores other origins and invalid URLs', async () => {
    const path = '/workbench/workspace/tracker?message=message-1'
    await expect(getTargetObjectFromUrl('https://example.test' + path)).resolves.toEqual({
      _id: 'message-1',
      _class: 'activity-message'
    })
    await expect(getTargetObjectFromUrl('https://other.test' + path)).resolves.toBeUndefined()
    await expect(getTargetObjectFromUrl('https://')).resolves.toBeUndefined()
  })
})
