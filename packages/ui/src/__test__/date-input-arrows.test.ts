// SPDX-License-Identifier: EPL-2.0

import * as dateFnsTz from 'date-fns-tz'
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const src = resolve(__dirname, '..')
const dateInputPath = resolve(src, 'components/calendar/DateInputBox.svelte')

test.each([
  ['2026-03-01T04:00:00Z', 'America/Los_Angeles', false, 'ArrowUp', ['28', '02', '2026']],
  ['2026-03-01T04:00:00Z', 'America/Los_Angeles', false, 'ArrowDown', ['27', '02', '2026']],
  ['2026-01-01T12:00:00Z', 'UTC', false, 'ArrowDown', ['01', '01', '2026']],
  ['2028-02-28T12:00:00Z', 'UTC', false, 'ArrowUp', ['29', '02', '2028']],
  ['2026-02-28T12:30:00Z', 'UTC', true, 'ArrowUp', ['01', '03', '2026', '12', '30']],
  ['2026-02-28T12:30:00Z', 'America/Los_Angeles', true, 'ArrowUp', ['01', '03', '2026', '04', '30']]
])('steps the day of %s in %s (withTime=%s, %s)', async (date, timeZone, withTime, key, expected) => {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(src, 'empty-date-input-fixture.svelte'))
  for (const component of ['Icon.svelte', 'Label.svelte', 'icons/Close.svelte']) {
    runtime.modules.set(resolve(src, 'components', component), empty)
  }
  runtime.modules.set('date-fns-tz', dateFnsTz)
  runtime.modules.set(src, {})
  runtime.modules.set(resolve(src, 'plugin'), { default: { string: {} } })
  const DateInputBox = runtime.load(dateInputPath).default as ComponentConstructor
  const component = new DateInputBox({
    target: document.body,
    props: { currentDate: new Date(date), timeZone, withTime }
  })

  try {
    await runtime.tick()
    const fields = Array.from(document.querySelectorAll<HTMLElement>('.digit'))
    fields[0].focus()
    fields[0].dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }))
    await runtime.tick()

    expect(fields.map((field) => field.textContent?.trim())).toEqual(expected)
  } finally {
    component.$destroy()
  }
})

test.each([
  ['2026-03-29T01:30:00Z', 'UTC', 3, ['29', '03', '2026', '02', '30'], '2026-03-29T02:30:00.000Z'],
  ['2026-03-08T09:30:00Z', 'America/Los_Angeles', 3, ['08', '03', '2026', '03', '30'], '2026-03-08T10:30:00.000Z'],
  ['2026-03-08T09:59:00Z', 'America/Los_Angeles', 4, ['08', '03', '2026', '03', '00'], '2026-03-08T10:00:00.000Z'],
  ['2026-11-01T08:30:00Z', 'America/Los_Angeles', 3, ['01', '11', '2026', '01', '30'], '2026-11-01T09:30:00.000Z']
])(
  'steps the bound instant %s in %s over a daylight-saving boundary',
  async (date, timeZone, field, expected, instant) => {
    const runtime = componentRuntime()
    const empty = runtime.evaluate('', resolve(src, 'empty-date-gap-fixture.svelte'))
    for (const component of ['Icon.svelte', 'Label.svelte', 'icons/Close.svelte']) {
      runtime.modules.set(resolve(src, 'components', component), empty)
    }
    runtime.modules.set('date-fns-tz', dateFnsTz)
    runtime.modules.set(src, {})
    runtime.modules.set(resolve(src, 'plugin'), { default: { string: {} } })
    runtime.modules.set('fixture-date-input', runtime.load(dateInputPath))
    const { default: Fixture } = runtime.evaluate(
      '<script>import DateInputBox from "fixture-date-input"; export let date; export let zone;</script>' +
        '<DateInputBox bind:currentDate={date} timeZone={zone} withTime/><output>{date.toISOString()}</output>',
      resolve(src, 'date-gap-fixture.svelte')
    ) as { default: ComponentConstructor }
    const component = new Fixture({ target: document.body, props: { date: new Date(date), zone: timeZone } })
    try {
      await runtime.tick()
      const fields = Array.from(document.querySelectorAll<HTMLElement>('.digit'))
      fields[field].focus()
      await runtime.tick()
      fields[field].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true }))
      await runtime.tick()
      expect(fields.map((value) => value.textContent?.trim())).toEqual(expected)
      expect(document.querySelector('output')?.textContent).toBe(instant)
    } finally {
      component.$destroy()
    }
  }
)
