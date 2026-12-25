// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import attachment, { type Attachment } from '@hcengineering/attachment'
import core, {
  Hierarchy,
  TxFactory,
  TxOperations,
  TxProcessor,
  type Client,
  type Blob,
  type Doc,
  type Domain,
  type Ref,
  type Tx,
  type TxCreateDoc,
  type TxRemoveDoc,
  type TxResult
} from '@hcengineering/core'
import gmail, { type NewMessage } from '@hcengineering/gmail'
import { OnAttachmentDelete } from '@hcengineering/server-attachment-resources'
import * as ts from 'typescript'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T> (): Deferred<T> {
  let finish: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    finish = resolve
  })
  return { promise, resolve: finish }
}

interface MemoryStore {
  client: TxOperations
  docs: Map<Ref<Doc>, Doc>
  files: Set<string>
  triggerRemovals: string[]
  hooks: {
    beforeCreateMessage?: (id: Ref<Doc>, index: number) => Promise<void>
  }
}

function createStore (files: string[]): MemoryStore {
  const docs = new Map<Ref<Doc>, Doc>()
  const storedFiles = new Set(files)
  const triggerRemovals: string[] = []
  const hooks: MemoryStore['hooks'] = {}
  const hierarchy = new Hierarchy()
  jest.spyOn(hierarchy, 'isDerived').mockReturnValue(false)
  jest.spyOn(hierarchy, 'findDomain').mockReturnValue('workspace' as Domain)
  let messageCreates = 0

  async function applyTx (tx: Tx): Promise<TxResult> {
    if (tx._class === core.class.TxCreateDoc) {
      const create = tx as TxCreateDoc<Doc>
      if (create.objectClass === gmail.class.NewMessage) {
        messageCreates++
        await hooks.beforeCreateMessage?.(create.objectId, messageCreates)
      }
      docs.set(create.objectId, TxProcessor.createDoc2Doc(create))
      return {}
    }
    if (tx._class === core.class.TxRemoveDoc) {
      const remove = tx as TxRemoveDoc<Doc>
      const removed = docs.get(remove.objectId)
      if (removed !== undefined) {
        const control = {
          removedMap: new Map([[removed._id, removed]]),
          ctx: {},
          storageAdapter: {
            remove: async (_ctx: unknown, _workspace: unknown, objectNames: string[]) => {
              triggerRemovals.push(...objectNames)
              for (const name of objectNames) storedFiles.delete(name)
            }
          },
          workspace: {},
          findAll: async () => await Promise.resolve([]),
          txFactory: new TxFactory(core.account.System)
        } as unknown as Parameters<typeof OnAttachmentDelete>[1]
        await OnAttachmentDelete([remove], control)
      }
      docs.delete(remove.objectId)
      return {}
    }
    throw new Error(`Unexpected transaction: ${tx._class}`)
  }

  const transport = {
    getHierarchy: () => hierarchy,
    tx: applyTx
  } as unknown as Client
  return { client: new TxOperations(transport, core.account.System), docs, files: storedFiles, triggerRemovals, hooks }
}

function attachments (store: MemoryStore): Attachment[] {
  return [...store.docs.values()].filter((doc): doc is Attachment => doc._class === attachment.class.Attachment)
}

async function addDraftAttachment (
  store: MemoryStore,
  parent: Ref<NewMessage>,
  file: string,
  id: string
): Promise<void> {
  await store.client.addCollection<NewMessage, Attachment>(
    attachment.class.Attachment,
    core.space.Workspace,
    parent,
    gmail.class.NewMessage,
    'attachments',
    { name: `${file}.txt`, file: file as Ref<Blob>, type: 'text/plain', size: 1, lastModified: 1 },
    id as Ref<Attachment>
  )
}

interface ComposerActions {
  sendMsg: () => Promise<void>
  removeAttachment: (attachment: Attachment) => Promise<void>
}

interface MultipleComposerActions extends ComposerActions {
  close: () => void
}

function loadActions (filename: string, withClose: boolean = false): string {
  const source = readFileSync(join(__dirname, '..', 'components', filename), 'utf8')
  const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1]
  if (script === undefined) throw new Error(`${filename} script not found`)
  const ast = ts.createSourceFile(filename, script, ts.ScriptTarget.Latest, true)
  const actions = ['sendMsg', 'removeAttachment'].map((name) => {
    const action = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
    if (action === undefined) throw new Error(`${name} not found in ${filename}`)
    return action.getText(ast)
  })
  if (withClose) {
    const closeHandler = source.match(/on:close=\{\(\) => \{([\s\S]*?)\n {2}\}\}/)?.[1]
    if (closeHandler === undefined) throw new Error(`close handler not found in ${filename}`)
    actions.push(`function close() {${closeHandler}}`)
  }
  return ts.transpileModule(
    `${actions.join('\n')}\nmodule.exports = { sendMsg, removeAttachment${withClose ? ', close' : ''} }`,
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }
  ).outputText
}

function evaluateActions<T> (code: string, context: Record<string, unknown>): T {
  const module = { exports: {} }
  runInNewContext(code, Object.assign(context, { module }))
  return module.exports as unknown as T
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

interface SingleHarness {
  actions: ComposerActions
  store: MemoryStore
  draft: Attachment
  finishRead: () => void
  forceRead: jest.Mock
}

async function singleMessageHarness (pendingRead: boolean = false): Promise<SingleHarness> {
  const store = createStore(['single-file'])
  const parent = 'single-message-id' as Ref<NewMessage>
  await addDraftAttachment(store, parent, 'single-file', 'single-attachment')
  const draft = attachments(store)[0]
  if (draft === undefined) throw new Error('Missing single-message draft')
  const read = deferred<undefined>()
  const forceRead = jest.fn(async () => {
    if (pendingRead) await read.promise
  })
  const deleteFile = jest.fn(async (file: string) => {
    store.files.delete(file)
  })
  const context = {
    attachmentP: attachment,
    getResource: async () => await Promise.resolve(deleteFile),
    client: store.client,
    inboxClient: { forceReadDoc: forceRead },
    obj: { subject: 'subject', to: 'recipient', status: 'new' },
    content: 'content',
    attachments: [draft],
    objectId: parent,
    plugin: { class: { NewMessage: gmail.class.NewMessage } },
    core,
    markupToJSON: (value: string) => value,
    markupToHtml: (value: string) => value,
    selectedIntegration: { createdBy: 'sender' },
    channel: { value: 'recipient' },
    copy: '',
    Analytics: { handleEvent: jest.fn() },
    GmailEvents: { SentEmail: 'sent' },
    generateId: () => 'next-message-id',
    dispatch: jest.fn(),
    saved: false,
    sending: false
  }
  return {
    actions: evaluateActions<ComposerActions>(loadActions('NewMessage.svelte'), context),
    store,
    draft,
    finishRead: () => {
      read.resolve(undefined)
    },
    forceRead
  }
}

interface TemplateProvider {
  set: jest.Mock
  fillTemplate: jest.Mock<Promise<string>, [string]>
  destroy: jest.Mock
}

interface MultipleHarness {
  actions: MultipleComposerActions
  store: MemoryStore
  draft: Attachment
  channels: Array<{ attachedTo: string, value: string }>
  templateProvider: TemplateProvider
  clearAttachments: () => void
}

async function multipleMessagesHarness (): Promise<MultipleHarness> {
  const store = createStore(['shared-file'])
  const parent = 'draft-id' as Ref<NewMessage>
  await addDraftAttachment(store, parent, 'shared-file', 'draft-attachment')
  const draft = attachments(store)[0]
  if (draft === undefined) throw new Error('Missing multi-message draft')
  const deleteFile = jest.fn(async (file: string) => {
    store.files.delete(file)
  })
  const templateProvider: TemplateProvider = {
    set: jest.fn(),
    fillTemplate: jest.fn(async (content: string) => await Promise.resolve(content)),
    destroy: jest.fn()
  }
  const templateResource = 'template-provider'
  let messageIds = 0
  const channels = [
    { attachedTo: 'first-contact', value: 'first-recipient' },
    { attachedTo: 'second-contact', value: 'second-recipient' }
  ]
  const context = {
    attachmentP: attachment,
    getResource: async (resource: string) =>
      await Promise.resolve(resource === templateResource ? () => templateProvider : deleteFile),
    templates: { function: { GetTemplateDataProvider: templateResource } },
    client: store.client,
    inboxClient: {
      forceReadDoc: async () => {
        await Promise.resolve(undefined)
      }
    },
    channels,
    contacts: [{ _id: 'first-contact' }, { _id: 'second-contact' }],
    contact: { class: { Contact: 'contact' } },
    selectedIntegration: { createdBy: 'sender' },
    subject: 'subject',
    content: 'content',
    copy: '',
    markupToJSON: (value: string) => value,
    markupToHtml: (value: string) => value,
    plugin: { class: { NewMessage: gmail.class.NewMessage } },
    core,
    generateId: () => `message-${messageIds++}`,
    Analytics: { handleEvent: jest.fn() },
    GmailEvents: { SentEmail: 'sent' },
    attachments: [draft],
    attachmentParentId: parent,
    dispatch: jest.fn(),
    saved: false,
    sending: false
  }
  return {
    actions: evaluateActions<MultipleComposerActions>(loadActions('NewMessages.svelte', true), context),
    store,
    draft,
    channels,
    templateProvider,
    clearAttachments: () => {
      context.attachments.length = 0
    }
  }
}

it('removes an unused single-message draft attachment and its file', async () => {
  const { actions, store, draft } = await singleMessageHarness()
  await actions.removeAttachment(draft)
  expect(store.docs.has(draft._id)).toBe(false)
  expect(store.files.has('single-file')).toBe(false)
  expect(store.triggerRemovals).toEqual(['single-file'])
})

it('keeps the single-message attachment record and file after the message is saved', async () => {
  const { actions, store, draft, finishRead, forceRead } = await singleMessageHarness(true)
  const sending = actions.sendMsg()
  try {
    await settle()
    expect(forceRead).toHaveBeenCalled()
    expect(store.docs.has('single-message-id' as Ref<Doc>)).toBe(true)
    await actions.removeAttachment(draft)
    expect(store.docs.has(draft._id)).toBe(true)
    expect(store.files.has('single-file')).toBe(true)
    expect(store.triggerRemovals).toEqual([])
  } finally {
    finishRead()
    await sending
  }
})

it('keeps the single-message attachment while message creation is pending', async () => {
  const { actions, store, draft } = await singleMessageHarness()
  const createStarted = deferred<undefined>()
  const finishCreate = deferred<undefined>()
  store.hooks.beforeCreateMessage = async () => {
    createStarted.resolve(undefined)
    await finishCreate.promise
  }

  const sending = actions.sendMsg()
  await createStarted.promise
  try {
    await actions.removeAttachment(draft)
    expect(store.docs.has(draft._id)).toBe(true)
    expect(store.files.has('single-file')).toBe(true)
    expect(store.triggerRemovals).toEqual([])
  } finally {
    finishCreate.resolve(undefined)
    await sending
  }
})

it('allows single-message attachment removal after message creation fails', async () => {
  const { actions, store, draft } = await singleMessageHarness()
  const error = new Error('create failed')
  store.hooks.beforeCreateMessage = async () => {
    await Promise.reject(error)
  }

  await expect(actions.sendMsg()).rejects.toThrow(error)
  await actions.removeAttachment(draft)

  expect(store.docs.has(draft._id)).toBe(false)
  expect(store.files.has('single-file')).toBe(false)
  expect(store.triggerRemovals).toEqual(['single-file'])
})

it.each(['NewMessage.svelte', 'NewMessages.svelte'])(
  '%s hides attachment removal while saving or sending',
  (filename) => {
    const source = readFileSync(join(__dirname, '..', 'components', filename), 'utf8')
    expect(source).toContain('removable={!saved && !sending}')
  }
)

it('disables the single-message send button while sending', () => {
  const source = readFileSync(join(__dirname, '..', 'components', 'NewMessage.svelte'), 'utf8')
  expect(source).toContain('disabled={sending || progress || isEmptyMarkup(content)}')
})

it('keeps the shared file and drafts after a later recipient fails', async () => {
  const { actions, store, draft } = await multipleMessagesHarness()
  const error = new Error('second recipient failed')
  store.hooks.beforeCreateMessage = async (_id, index) => {
    await (index === 2 ? Promise.reject(error) : Promise.resolve(undefined))
  }

  await expect(actions.sendMsg()).rejects.toThrow(error)
  actions.close()
  await settle()

  expect(attachments(store).filter((item) => item.attachedTo !== draft.attachedTo)).toHaveLength(2)
  expect(store.docs.has(draft._id)).toBe(true)
  expect(store.files.has('shared-file')).toBe(true)
  expect(store.triggerRemovals).toEqual([])
})

it('leaves draft records and files alone when removed after the first recipient is saved', async () => {
  const { actions, store, draft, templateProvider } = await multipleMessagesHarness()
  const secondFill = deferred<string>()
  const secondStarted = deferred<undefined>()
  templateProvider.fillTemplate
    .mockImplementationOnce(async (content) => await Promise.resolve(content))
    .mockImplementationOnce(async () => {
      secondStarted.resolve(undefined)
      return await secondFill.promise
    })

  const sending = actions.sendMsg()
  await secondStarted.promise
  try {
    await actions.removeAttachment(draft)
    expect(store.docs.has(draft._id)).toBe(true)
    expect(store.files.has('shared-file')).toBe(true)
    expect(store.triggerRemovals).toEqual([])
  } finally {
    secondFill.resolve('second content')
    await sending
  }
})

it('creates attachment records before each message with their initial count', async () => {
  const { actions, store } = await multipleMessagesHarness()
  const attachmentsAtCreate: number[] = []
  store.hooks.beforeCreateMessage = async (id) => {
    attachmentsAtCreate.push(attachments(store).filter((item) => item.attachedTo === id).length)
    await Promise.resolve(undefined)
  }

  await actions.sendMsg()

  expect(attachmentsAtCreate).toEqual([1, 1])
  const messages = [...store.docs.values()].filter((doc): doc is NewMessage => doc._class === gmail.class.NewMessage)
  expect(messages.map((message) => message.attachments)).toEqual([1, 1])
})

it('keeps every sent attachment when closed during sending and the live list changes', async () => {
  const { actions, store, draft, templateProvider, clearAttachments } = await multipleMessagesHarness()
  const secondFill = deferred<string>()
  const secondStarted = deferred<undefined>()
  templateProvider.fillTemplate
    .mockImplementationOnce(async (content) => await Promise.resolve(content))
    .mockImplementationOnce(async () => {
      secondStarted.resolve(undefined)
      return await secondFill.promise
    })

  const sending = actions.sendMsg()
  await secondStarted.promise
  actions.close()
  clearAttachments()
  await settle()
  secondFill.resolve('second content')
  await sending

  expect(attachments(store).filter((item) => item.attachedTo !== draft.attachedTo)).toHaveLength(2)
  expect(store.docs.has(draft._id)).toBe(true)
  expect(store.files.has('shared-file')).toBe(true)
  expect(store.triggerRemovals).toEqual([])
})

it('keeps drafts and sent files when closed after sending', async () => {
  const { actions, store, draft, channels } = await multipleMessagesHarness()
  channels.pop()
  await actions.sendMsg()
  actions.close()
  await settle()

  expect(attachments(store)).toHaveLength(2)
  expect(store.docs.has(draft._id)).toBe(true)
  expect(store.files.has('shared-file')).toBe(true)
  expect(store.triggerRemovals).toEqual([])
})

it('cleans up an unused multi-message draft through the real trigger', async () => {
  const { actions, store, draft } = await multipleMessagesHarness()
  actions.close()
  await settle()

  expect(store.docs.has(draft._id)).toBe(false)
  expect(store.files.has('shared-file')).toBe(false)
  expect(store.triggerRemovals).toEqual(['shared-file'])
})

it('ignores an overlapping send while the first send is pending', async () => {
  const { actions, store, templateProvider } = await multipleMessagesHarness()
  const firstFill = deferred<string>()
  const firstStarted = deferred<undefined>()
  templateProvider.fillTemplate
    .mockImplementationOnce(async () => {
      firstStarted.resolve(undefined)
      return await firstFill.promise
    })
    .mockResolvedValueOnce('second send')

  const first = actions.sendMsg()
  await firstStarted.promise
  await actions.sendMsg()
  firstFill.resolve('first content')
  await first

  expect([...store.docs.values()].filter((doc) => doc._class === gmail.class.NewMessage)).toHaveLength(2)
})
