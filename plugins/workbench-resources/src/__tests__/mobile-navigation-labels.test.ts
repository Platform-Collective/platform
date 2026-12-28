// SPDX-License-Identifier: EPL-2.0
import type { Application } from '@hcengineering/workbench'
import { tick } from 'svelte'
import { writable } from 'svelte/store'

import MobileNavigation from '../components/MobileNavigation.svelte'

const inboxText = 'Ein besonders langer übersetzter Posteingangstitel'
const inbox: Application = {
  _id: 'workbench:application:Inbox' as Application['_id'],
  _class: 'workbench:class:Application' as Application['_class'],
  space: 'core:space:Model' as Application['space'],
  modifiedBy: 'test:person' as Application['modifiedBy'],
  modifiedOn: 0,
  alias: 'inbox',
  label: 'inbox' as Application['label'],
  icon: 'icon:inbox' as Application['icon'],
  hidden: false
}

jest.mock('@hcengineering/platform', () => ({
  translateCB: (label: string, _params: unknown, _language: string, callback: (text: string) => void) => {
    callback(label === 'inbox' ? inboxText : label)
  }
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { string: { Search: 'Search' } },
  Icon: jest.requireActual('./SlotStub.svelte').default,
  Label: jest.requireActual('./MobileNavigationLabelStub.svelte').default,
  languageStore: writable('de'),
  location: writable({ path: ['workbench', 'workspace'] })
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { string: { Issues: 'Issues', Navigation: 'Navigation', MobileMore: 'More' } }
}))
jest.mock('../mobile-navigation', () => ({
  applicationLocation: (alias: string) => `/${alias}`,
  followApplication: jest.fn()
}))

test('the compact Inbox label exposes its full translation on hover and as link text', async () => {
  const target = document.createElement('div')
  const navigation = new MobileNavigation({
    target,
    props: {
      issues: undefined,
      inbox,
      activeAlias: 'inbox',
      unread: true,
      moreOpen: false,
      hidden: false
    }
  })
  try {
    await tick()
    const link = target.querySelector('a[href="/inbox"]')
    expect(link?.textContent?.trim()).toBe(inboxText)
    expect(link?.querySelector('[title]')?.getAttribute('title')).toBe(inboxText)
  } finally {
    navigation.$destroy()
  }
})
