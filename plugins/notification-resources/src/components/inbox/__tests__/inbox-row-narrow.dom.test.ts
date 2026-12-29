/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileString } from 'sass'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface ComponentRuntimeModule {
  componentRuntime: () => ComponentRuntime
}

interface StyleModule {
  componentStyles: (filename: string, viewport: Viewport) => string
  installStyles: (css: string) => () => void
}

interface Viewport {
  width: number
}

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

interface InboxRow {
  root: HTMLElement
  left: HTMLElement
  header: HTMLElement
  separator: HTMLElement | null
  excerpt: HTMLElement
  additional: HTMLElement
  right: HTMLElement
}

interface MountedRow {
  row: InboxRow
  settle: () => Promise<void>
  destroy: () => void
}

const repository = resolve(__dirname, '../../../../../../')
const runtimeHelpers = resolve(repository, 'packages/ui/src/__test__')
const activitySource = resolve(repository, 'plugins/activity-resources/src')
const activityComponents = resolve(activitySource, 'components')
const inboxComponents = resolve(__dirname, '..')
const themeStyles = resolve(repository, 'packages/theme/styles')
const previewStyles = resolve(activityComponents, 'BasePreview.svelte')
const part = resolve(__dirname, 'InboxRowPart.svelte')
const chatPreview = resolve(
  repository,
  'plugins/chunter-resources/src/components/chat-message/ChatMessagePreview.svelte'
)

const { componentRuntime } = jest.requireActual<ComponentRuntimeModule>(resolve(runtimeHelpers, 'svelte-component'))
const { componentStyles, installStyles } = jest.requireActual<StyleModule>(resolve(runtimeHelpers, 'svelte-styles'))

const themeCss = compileString(readFileSync(resolve(themeStyles, '_layouts.scss'), 'utf8'), {
  loadPaths: [themeStyles]
}).css

// Synthetic identifiers and content: a long sender, a timestamp, additional content and unbroken text.
const activityInboxNotification = 'notification:class:ActivityInboxNotification'
const activityMessagePreview = 'activity:mixin:ActivityMessagePreview'
const chatMessage = 'chunter:class:ChatMessage'
const longSender = 'Maximilian Alexandrina Constantinopoulou-Johnson'
const timestamp = 1767225600000
const unbrokenText = 'unbroken-inbox-message-'.repeat(24)
const attachmentCount = 3
const attachmentName = 'Quarterly-planning-and-delivery-notes-'.repeat(12) + '.pdf'
const notification = {
  _id: 'inbox-notification-1',
  _class: activityInboxNotification,
  combinedMessages: [
    {
      _id: 'chat-message-1',
      _class: chatMessage,
      message: unbrokenText,
      createdBy: 'account-1',
      createdOn: timestamp,
      attachments: attachmentCount
    }
  ]
}

const firstLineHeight = '2.375rem'
const narrowViewports = [390, 480]
const desktopViewports = [481, 1280]
const compactRowWidth = 280
const sidePanelWidth = 420

let rowWidth = 0

function child (parent: HTMLElement, selector: string): HTMLElement {
  const element = parent.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`Missing ${selector}`)
  return element
}

/** Mounts the real inbox row with the message presenter replaced by a synthetic one. */
function mountInboxRow (
  viewport: Viewport,
  kind: 'message' | 'bundle' | 'content-only' | 'attachments' = 'message'
): MountedRow {
  const runtime = componentRuntime()
  const blank = runtime.evaluate('<span />', part).default
  const text = runtime.evaluate(
    '<script>export let message</script><span class="markup"><p class="p-inline overflow-label">{message}</p></span>',
    part
  ).default
  const label = runtime.evaluate('<script>export let label</script><span>{label}</span>', part).default
  const sender = runtime.evaluate(
    '<script>export let props</script><span class="sender">{props.person?.name}</span>',
    part
  ).default
  const clock = runtime.evaluate('<script>export let value</script><span>{value}</span>', part).default
  const component = runtime.evaluate(
    `<script>
       export let is
       export let props
     </script>
     <svelte:component this={is} {...props} on:click />`,
    part
  ).default

  // The message presenter needs the service substitutes, so the hierarchy looks it up when the row mounts.
  const messagePresenter: { component: unknown } = { component: undefined }
  const client = {
    getHierarchy: () => ({
      classHierarchyMixin: (_class: string, mixin: string): unknown => {
        if (_class !== chatMessage || mixin !== activityMessagePreview) return undefined
        return { presenter: messagePresenter.component }
      },
      getClass: () => ({ label: 'Document' }),
      isDerived: (_class: string, base: string): boolean => _class === base
    })
  }

  runtime.modules.set('@hcengineering/activity', {
    default: {
      extension: { ActivityEmployeePresenter: 'activityEmployeePresenter' },
      icon: { Activity: 'activity' }
    }
  })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  runtime.modules.set('@hcengineering/contact', {})
  runtime.modules.set('@hcengineering/contact-resources', {
    Avatar: blank,
    SystemAvatar: blank,
    getPersonByPersonIdCb: (_account: unknown, onPerson: (person: { name: string }) => void): void => {
      onPerson({ name: longSender })
    }
  })
  runtime.modules.set('@hcengineering/core', {
    default: { string: { System: 'System' } },
    SortingOrder: { Descending: 'Descending' }
  })
  runtime.modules.set('@hcengineering/emoji', { default: { component: {} } })
  runtime.modules.set('@hcengineering/notification', {
    default: { class: { ActivityInboxNotification: activityInboxNotification, InboxNotification: 'inbox' } }
  })
  runtime.modules.set('@hcengineering/platform', { getEmbeddedLabel: (value: string): string => value })
  runtime.modules.set('@hcengineering/presentation', {
    Component: component,
    LiteMessageViewer: text,
    ComponentExtensions: sender,
    createQuery: () => ({ query: jest.fn(), unsubscribe: jest.fn() }),
    getClient: () => client
  })
  runtime.modules.set('@hcengineering/text', {
    isEmptyMarkup: (): boolean => false,
    markupToText: (markup: string): string => markup
  })
  runtime.modules.set('@hcengineering/ui', {
    Component: component,
    Icon: blank,
    Label: label,
    TimeSince: clock,
    resizeObserver: (element: HTMLElement, onResize: (element: HTMLElement) => void): { destroy: () => void } => {
      onResize(element)
      return { destroy: () => {} }
    },
    showPopup: jest.fn(),
    tooltip: () => ({ destroy: (): void => {} })
  })
  runtime.modules.set('@hcengineering/view-resources', {
    DocNavLink: blank,
    classIcon: (): string => 'activity',
    getActions: async (): Promise<unknown[]> => []
  })
  runtime.modules.set(resolve(activitySource, 'plugin'), {
    default: { mixin: { ActivityMessagePreview: activityMessagePreview } }
  })
  runtime.modules.set(resolve(activitySource, 'utils'), { updateDocReactions: jest.fn() })
  for (const name of [
    'CommonInboxNotificationPresenter',
    'MentionInboxNotificationPresenter',
    'ReactionInboxNotificationPresenter'
  ]) {
    runtime.modules.set(resolve(inboxComponents, `${name}.svelte`), { default: blank })
  }

  // A message presenter of the same shape as the chat message preview: text plus additional content.
  // The preview is imported relative to the virtual location of the fixture.
  messagePresenter.component = runtime.evaluate(
    `<script>
       import BaseMessagePreview from '../../../../../activity-resources/src/components/activity-message/BaseMessagePreview.svelte'
       export let value
       export let type
       export let readonly
       export let actions
     </script>
     <BaseMessagePreview
       text={${kind === 'bundle' ? 'undefined' : 'value.message'}}
       message={value}
       type={${kind === 'content-only' ? "'content-only'" : 'type'}}
       {readonly}
       {actions}
       on:click
     >
       <span class="attachments">{value.attachments} attachments: ${attachmentName}</span>
     </BaseMessagePreview>`,
    part
  ).default
  if (kind === 'attachments') {
    messagePresenter.component = loadChatPreview(runtime, blank)
  }
  const ActivityMessagePreview = runtime.load(
    resolve(activityComponents, 'activity-message/ActivityMessagePreview.svelte')
  ).default
  runtime.modules.set('@hcengineering/activity-resources', {
    ActivityMessagePreview,
    combineActivityMessages: (messages: unknown[]): unknown[] => messages,
    sortActivityMessages: (messages: unknown[]): unknown[] => messages
  })

  const removeStyles = installStyles(
    [themeCss, componentStyles(previewStyles, viewport), componentStyles(chatPreview, viewport)].join('\n')
  )
  const InboxNotificationPresenter = runtime.load(resolve(inboxComponents, 'InboxNotificationPresenter.svelte'))
    .default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const inboxRow = new InboxNotificationPresenter({ target, props: { value: notification } })

  const root = child(target, '.root')
  return {
    row: {
      root,
      left: child(root, '.left'),
      get header (): HTMLElement {
        return child(root, '.header')
      },
      separator: root.querySelector('.separator, .dot'),
      get excerpt (): HTMLElement {
        return child(root, '.left > .textContent')
      },
      additional: child(root, kind === 'attachments' ? '.left > .secondaryColor' : '.attachments'),
      right: child(root, '.right')
    },
    settle: async (): Promise<void> => {
      await runtime.tick()
      await Promise.resolve()
    },
    destroy: (): void => {
      inboxRow.$destroy()
      target.remove()
      removeStyles()
    }
  }
}

/** The real chat message preview for a message that has attachments but no text. */
function loadChatPreview (runtime: ComponentRuntime, blank: unknown): unknown {
  runtime.modules.set('@hcengineering/attachment', {
    default: { class: { Attachment: 'attachment' }, icon: {}, string: { Attachments: 'Attachments' } }
  })
  runtime.modules.set('@hcengineering/attachment-resources', { AttachmentsTooltip: blank })
  runtime.modules.set('@hcengineering/presentation', {
    ...(runtime.modules.get('@hcengineering/presentation') as Record<string, unknown>),
    createQuery: () => ({
      query: (_class: string, _query: unknown, onResult: (docs: Array<{ name: string }>) => void): void => {
        onResult([{ name: attachmentName }])
      },
      unsubscribe: jest.fn()
    })
  })
  runtime.modules.set('@hcengineering/text', {
    isEmptyMarkup: (): boolean => true,
    markupToText: (markup: string): string => markup
  })
  runtime.modules.set('@hcengineering/activity-resources', {
    BaseMessagePreview: runtime.load(resolve(activityComponents, 'activity-message/BaseMessagePreview.svelte')).default
  })
  return runtime.load(chatPreview).default
}

function styles (element: HTMLElement): CSSStyleDeclaration {
  return window.getComputedStyle(element)
}

/** An absent separator takes no space; a present one reports how the stylesheet displays it. */
function separatorDisplay (row: InboxRow): string {
  return row.separator === null ? 'absent' : styles(row.separator).display
}

beforeEach(() => {
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => rowWidth)
})

afterEach(() => {
  document.body.replaceChildren()
  document.head.replaceChildren()
  jest.restoreAllMocks()
})

describe.each(narrowViewports)('full-screen inbox row at %i px', (width) => {
  let mounted: MountedRow | undefined

  beforeEach(async () => {
    rowWidth = width - 40
    mounted = mountInboxRow({ width })
    await mounted.settle()
  })

  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
  })

  function row (): InboxRow {
    if (mounted === undefined) throw new Error('The inbox row is not mounted')
    return mounted.row
  }

  it('shows the sender, the timestamp, the excerpt and the additional content', () => {
    const text = row().root.textContent ?? ''

    expect(row().root.classList.contains('compact')).toBe(false)
    expect(text).toContain(longSender)
    expect(text).toContain(String(timestamp))
    expect(text).toContain(unbrokenText)
    expect(text).toContain(`${attachmentCount} attachments`)
  })

  it('wraps the message and clamps all its paragraphs together to two lines', () => {
    const { excerpt } = row()
    const paragraph = styles(child(excerpt, 'p.p-inline.overflow-label'))

    expect(styles(excerpt).getPropertyValue('-webkit-line-clamp')).toBe('2')
    expect(styles(excerpt).display).toBe('-webkit-box')
    expect(styles(excerpt).maxHeight).toBe('none')
    expect(styles(excerpt).overflow).toBe('hidden')
    expect(paragraph.whiteSpace).toBe('normal')
    expect(paragraph.overflowWrap).toBe('anywhere')
    // Only lines of paragraphs in the same formatting context count towards the clamp.
    expect(paragraph.overflow).toBe('visible')
    expect(paragraph.getPropertyValue('-webkit-line-clamp')).toBe('')
  })

  it('keeps the sender and timestamp on the first row and spans both columns below', () => {
    const { root, left, header, right, excerpt, additional } = row()

    expect(styles(root).display).toBe('grid')
    expect(styles(root).gridTemplateColumns).toBe('minmax(0, 1fr) auto')
    expect(styles(left).display).toBe('contents')
    expect(styles(header).gridRow).toBe('1')
    expect(styles(header).gridColumn).toBe('1')
    expect(styles(header).minWidth).toBe('0')
    expect(styles(header).overflow).toBe('hidden')
    expect(styles(right).gridRow).toBe('1')
    expect(styles(right).gridColumn).toBe('2')
    expect(styles(excerpt).gridColumn).toMatch(/^1\s*\/\s*-1$/)
    expect(styles(additional).gridColumn).toMatch(/^1\s*\/\s*-1$/)
    expect(separatorDisplay(row())).toBe('none')
  })
})

describe.each(desktopViewports)('desktop inbox preview at %i px', (width) => {
  let mounted: MountedRow | undefined

  beforeEach(async () => {
    rowWidth = sidePanelWidth
    mounted = mountInboxRow({ width })
    await mounted.settle()
  })

  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
  })

  it('keeps the single-line layout of the side panel', () => {
    if (mounted === undefined) throw new Error('The inbox row is not mounted')
    const { root, left, header, excerpt, right } = mounted.row

    expect(root.classList.contains('compact')).toBe(false)
    expect(styles(root).height).toBe(firstLineHeight)
    expect(styles(root).alignItems).toBe('center')
    expect(styles(left).flexWrap).toBe('')
    expect(styles(left).height).toBe('100%')
    expect(styles(excerpt).display).toBe('inline')
    expect(styles(excerpt).maxHeight).toBe('1.25rem')
    expect(styles(excerpt).whiteSpace).toBe('nowrap')
    expect(styles(excerpt).getPropertyValue('-webkit-line-clamp')).toBe('')
    expect(styles(header).minHeight).toBe('')
    expect(styles(header).overflow).toBe('')
    expect(styles(right).minHeight).toBe('')
    expect(separatorDisplay(mounted.row)).not.toBe('none')
  })
})

it.each([...narrowViewports, ...desktopViewports])('lays out slot-only bundle content at %i px', async (width) => {
  rowWidth = width - 40
  const mounted = mountInboxRow({ width }, 'bundle')
  try {
    await mounted.settle()
    const { root, additional } = mounted.row

    expect(root.querySelector('.textContent')).toBeNull()
    expect(additional.textContent).toContain(attachmentName)
    if (width <= 480) {
      expect(styles(additional).gridColumn).toMatch(/^1\s*\/\s*-1$/)
      expect(styles(additional).maxWidth).toBe('100%')
      expect(styles(additional).maxHeight).toBe('none')
      expect(styles(additional).overflow).toBe('hidden')
    } else {
      expect(styles(additional).gridColumn).toBe('')
    }
  } finally {
    mounted.destroy()
  }
})

it.each([...narrowViewports, ...desktopViewports])('limits the attachment names at %i px', async (width) => {
  rowWidth = width - 40
  const mounted = mountInboxRow({ width }, 'attachments')
  try {
    await mounted.settle()
    const { additional } = mounted.row

    expect(additional.textContent).toContain(attachmentName)
    expect(styles(additional).getPropertyValue('-webkit-line-clamp')).toBe(width <= 480 ? '2' : '')
  } finally {
    mounted.destroy()
  }
})

it('hides the separator in a compact full preview at 390 px', async () => {
  rowWidth = compactRowWidth
  const mounted = mountInboxRow({ width: 390 })
  try {
    await mounted.settle()
    expect(mounted.row.root.classList.contains('compact')).toBe(true)
    expect(separatorDisplay(mounted.row)).toBe('none')
  } finally {
    mounted.destroy()
  }
})

it('keeps content-only previews out of the narrow full-preview grid', async () => {
  rowWidth = compactRowWidth
  const mounted = mountInboxRow({ width: 390 }, 'content-only')
  try {
    await mounted.settle()
    const { root, excerpt } = mounted.row

    expect(root.classList.contains('contentOnly')).toBe(true)
    expect(styles(root).display).toBe('flex')
    expect(styles(excerpt).gridColumn).toBe('')
    expect(styles(child(excerpt, 'p')).getPropertyValue('-webkit-line-clamp')).toBe('')
  } finally {
    mounted.destroy()
  }
})
