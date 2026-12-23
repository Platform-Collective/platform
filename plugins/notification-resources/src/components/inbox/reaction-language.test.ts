/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import notification, { notificationId } from '@hcengineering/notification'
import * as platform from '@hcengineering/platform'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => {
  $destroy: () => void
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)
const catalogs = resolve(__dirname, '../../../../notification-assets/lang')

/** Mounts the reaction row and returns the label it passes to the shared preview. */
function reactionLabel (): { label: platform.IntlString, lowercase: boolean } {
  const { modules, evaluate, load } = componentRuntime()
  const empty = evaluate('', resolve(__dirname, 'empty.svelte')).default
  const preview = evaluate(
    `<script>
       export let intlLabel
       export let lower = false
     </script>
     <span data-label={intlLabel} data-lower={lower} />`,
    resolve(__dirname, 'test-preview.svelte')
  ).default

  modules.set('@hcengineering/activity-resources', { ActivityMessagePreview: empty, BasePreview: preview })
  modules.set('@hcengineering/emoji-resources', { EmojiPresenter: empty })
  modules.set('@hcengineering/notification', { default: notification })
  modules.set('@hcengineering/platform', platform)
  modules.set('@hcengineering/presentation', { createQuery: () => ({ query: jest.fn() }) })

  const Presenter = load(resolve(__dirname, 'ReactionInboxNotificationPresenter.svelte'))
    .default as ComponentConstructor
  const target = document.createElement('div')
  const value = { attachedTo: 'message-1', attachedToClass: 'message', createdBy: 'sender', createdOn: 1, emoji: '👍' }
  const presenter = new Presenter({ target, props: { value, object: undefined } })
  const row = target.querySelector<HTMLElement>('[data-label]')
  const result = {
    label: (row?.dataset.label ?? '') as platform.IntlString,
    lowercase: row?.dataset.lower === 'true'
  }
  presenter.$destroy()
  return result
}

beforeAll(() => {
  platform.addStringsLoader(notificationId, async (lang) =>
    JSON.parse(readFileSync(resolve(catalogs, `${lang}.json`), 'utf8'))
  )
})

it.each([
  ['en', 'reacted to your message'],
  ['de', 'reagierte auf Ihre Nachricht'],
  ['fr', 'a réagi à votre message']
])('shows the reaction text of the inbox row in %s', async (language, expected) => {
  await expect(platform.translate(reactionLabel().label, {}, language)).resolves.toBe(expected)
})

it('keeps the capitalization of the translation', () => {
  expect(reactionLabel().lowercase).toBe(false)
})
