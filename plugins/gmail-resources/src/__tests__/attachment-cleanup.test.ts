// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import * as ts from 'typescript'

interface TestAttachment {
  file: string
}

interface Harness {
  sendMsg: () => Promise<void>
  removeAttachment: (attachment: TestAttachment) => Promise<void>
  close?: () => void
  attachment: TestAttachment
  client: {
    createDoc: jest.Mock
    removeCollection: jest.Mock
  }
  deleteFile: jest.Mock
  finishSend: (sending: Promise<void>) => Promise<void>
}

interface MultipleMessagesHarness extends Harness {
  close: () => void
  client: {
    createDoc: jest.Mock
    removeCollection: jest.Mock
    addCollection: jest.Mock
  }
  inboxClient: {
    forceReadDoc: jest.Mock
  }
  templateProvider: {
    fillTemplate: jest.Mock
  }
  channels: Array<{ attachedTo: string, value: string }>
}

function loadActions (filename: string, withClose: boolean = false): { code: string } {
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
  return {
    code: ts.transpileModule(
      `${actions.join('\n')}\nmodule.exports = { sendMsg, removeAttachment${withClose ? ', close' : ''} }`,
      {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
      }
    ).outputText
  }
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function singleMessageHarness (): Harness {
  const { code } = loadActions('NewMessage.svelte')
  const attachment = {
    _class: 'attachment',
    space: 'workspace',
    _id: 'attachment-id',
    attachedTo: 'message-id',
    attachedToClass: 'new-message',
    file: 'stored-file'
  }
  const deleteFile = jest.fn().mockResolvedValue(undefined)
  const client = {
    createDoc: jest.fn().mockResolvedValue('message-id'),
    removeCollection: jest.fn().mockResolvedValue(undefined)
  }
  let readComplete: () => void = () => {}
  const readPending = new Promise<void>((resolve) => {
    readComplete = () => {
      resolve()
    }
  })
  const inboxClient = { forceReadDoc: jest.fn().mockReturnValue(readPending) }
  const module = { exports: {} }
  runInNewContext(code, {
    module,
    attachment,
    attachmentP: { class: { Attachment: 'attachment' }, helper: { DeleteFile: 'delete-file' } },
    getResource: async () => deleteFile,
    client,
    inboxClient,
    obj: {},
    content: 'content',
    attachments: [attachment],
    objectId: 'message-id',
    plugin: { class: { NewMessage: 'new-message' } },
    core: { space: { Workspace: 'workspace' } },
    markupToJSON: (value: string) => value,
    markupToHtml: (value: string) => value,
    selectedIntegration: { createdBy: 'sender' },
    channel: { value: 'recipient' },
    copy: '',
    Analytics: { handleEvent: jest.fn() },
    GmailEvents: { SentEmail: 'sent' },
    generateId: () => 'next-message-id',
    dispatch: jest.fn(),
    saved: false
  })
  const actions = module.exports as Pick<Harness, 'sendMsg' | 'removeAttachment'>
  return {
    ...actions,
    attachment,
    client,
    deleteFile,
    finishSend: async (sending) => {
      readComplete()
      await sending
    }
  }
}

function multipleMessagesHarness (): MultipleMessagesHarness {
  const { code } = loadActions('NewMessages.svelte', true)
  const attachment = {
    _class: 'attachment',
    space: 'workspace',
    _id: 'attachment-id',
    attachedTo: 'draft-id',
    attachedToClass: 'new-message',
    file: 'shared-file',
    name: 'shared.txt',
    type: 'text/plain',
    size: 1,
    lastModified: 1
  }
  const deleteFile = jest.fn().mockResolvedValue(undefined)
  const client = {
    createDoc: jest.fn().mockResolvedValue('message-id'),
    removeCollection: jest.fn().mockResolvedValue(undefined),
    addCollection: jest.fn().mockResolvedValue('copied-attachment-id')
  }
  let readComplete: () => void = () => {}
  const readPending = new Promise<void>((resolve) => {
    readComplete = () => {
      resolve()
    }
  })
  const inboxClient = { forceReadDoc: jest.fn().mockReturnValue(readPending) }
  const templateProvider = {
    set: jest.fn(),
    fillTemplate: jest.fn().mockResolvedValue('content'),
    destroy: jest.fn()
  }
  const templateResource = 'template-provider'
  const channels = [{ attachedTo: 'contact-id', value: 'recipient' }]
  const module = { exports: {} }
  runInNewContext(code, {
    module,
    attachmentP: { class: { Attachment: 'attachment' }, helper: { DeleteFile: 'delete-file' } },
    getResource: async (resource: string) => (resource === templateResource ? () => templateProvider : deleteFile),
    templates: { function: { GetTemplateDataProvider: templateResource } },
    client,
    inboxClient,
    channels,
    contacts: [{ _id: 'contact-id' }, { _id: 'second-contact-id' }],
    contact: { class: { Contact: 'contact' } },
    selectedIntegration: { createdBy: 'sender' },
    subject: 'subject',
    content: 'content',
    copy: '',
    markupToJSON: (value: string) => value,
    markupToHtml: (value: string) => value,
    plugin: { class: { NewMessage: 'new-message' } },
    core: { space: { Workspace: 'workspace' } },
    Analytics: { handleEvent: jest.fn() },
    GmailEvents: { SentEmail: 'sent' },
    attachments: [attachment],
    attachmentParentId: 'draft-id',
    dispatch: jest.fn(),
    saved: false,
    sending: false
  })
  const actions = module.exports as Pick<MultipleMessagesHarness, 'sendMsg' | 'removeAttachment' | 'close'>
  return {
    ...actions,
    attachment,
    client,
    inboxClient,
    templateProvider,
    channels,
    deleteFile,
    finishSend: async (sending) => {
      readComplete()
      await sending
    }
  }
}

describe.each([
  ['NewMessage.svelte', singleMessageHarness],
  ['NewMessages.svelte', multipleMessagesHarness]
])('%s attachment cleanup', (_filename, createHarness) => {
  it('deletes a freshly uploaded file that has not been saved', async () => {
    const harness = createHarness()
    await harness.removeAttachment(harness.attachment)
    expect(harness.deleteFile).toHaveBeenCalledWith(harness.attachment.file)
  })

  it('only detaches the file once its message has been saved', async () => {
    const harness = createHarness()
    const sending = harness.sendMsg()
    await settle()
    try {
      await harness.removeAttachment(harness.attachment)
      expect(harness.deleteFile).not.toHaveBeenCalled()
    } finally {
      await harness.finishSend(sending)
    }
  })
})

describe('NewMessages.svelte panel close', () => {
  it('removes draft attachments without deleting shared files after a later recipient fails', async () => {
    const harness = multipleMessagesHarness()
    harness.channels.push({ attachedTo: 'second-contact-id', value: 'second-recipient' })
    harness.inboxClient.forceReadDoc.mockResolvedValue(undefined)
    harness.client.createDoc
      .mockResolvedValueOnce('first-message-id')
      .mockRejectedValueOnce(new Error('second recipient failed'))

    await expect(harness.sendMsg()).rejects.toThrow('second recipient failed')
    harness.close()
    await settle()

    expect(harness.client.removeCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'attachment-id',
      'draft-id',
      'new-message',
      'attachments'
    )
    expect(harness.client.addCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'first-message-id',
      'new-message',
      'attachments',
      {
        name: 'shared.txt',
        file: 'shared-file',
        type: 'text/plain',
        size: 1,
        lastModified: 1
      }
    )
    expect(harness.client.removeCollection).toHaveBeenCalledTimes(1)
    expect(harness.deleteFile).not.toHaveBeenCalled()
  })

  it('keeps files available when closed while template filling is pending', async () => {
    const harness = multipleMessagesHarness()
    let finishTemplate: (content: string) => void = () => {}
    harness.templateProvider.fillTemplate.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishTemplate = resolve
      })
    )

    const sending = harness.sendMsg()
    await settle()
    expect(harness.templateProvider.fillTemplate).toHaveBeenCalled()
    harness.close()
    await settle()
    finishTemplate('content')
    await harness.finishSend(sending)

    expect(harness.client.removeCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'attachment-id',
      'draft-id',
      'new-message',
      'attachments'
    )
    expect(harness.client.addCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'message-id',
      'new-message',
      'attachments',
      expect.objectContaining({ file: 'shared-file' })
    )
    expect(harness.deleteFile).not.toHaveBeenCalled()
  })

  it('ignores a second send while template filling is pending, including after close', async () => {
    const harness = multipleMessagesHarness()
    let finishTemplate: (content: string) => void = () => {}
    harness.templateProvider.fillTemplate
      .mockReturnValueOnce(
        new Promise<string>((resolve) => {
          finishTemplate = resolve
        })
      )
      .mockRejectedValueOnce(new Error('second send started'))

    const sending = harness.sendMsg()
    await settle()
    const secondSend = harness.sendMsg().catch(() => {})
    await secondSend
    harness.close()
    await settle()
    finishTemplate('content')
    await harness.finishSend(sending)

    expect(harness.templateProvider.fillTemplate).toHaveBeenCalledTimes(1)
    expect(harness.client.createDoc).toHaveBeenCalledTimes(1)
    expect(harness.client.removeCollection).toHaveBeenCalledTimes(1)
    expect(harness.client.addCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'message-id',
      'new-message',
      'attachments',
      expect.objectContaining({ file: 'shared-file' })
    )
    expect(harness.deleteFile).not.toHaveBeenCalled()
  })

  it('removes draft attachments and deletes unused files without sending', async () => {
    const harness = multipleMessagesHarness()
    harness.close()
    await settle()

    expect(harness.client.removeCollection).toHaveBeenCalledWith(
      'attachment',
      'workspace',
      'attachment-id',
      'draft-id',
      'new-message',
      'attachments'
    )
    expect(harness.deleteFile).toHaveBeenCalledWith('shared-file')
  })
})
