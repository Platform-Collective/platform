// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

/** Any nested property is an id made of its path, like the ids of a plugin. */
function pluginStub (path: string): any {
  return new Proxy(
    {},
    {
      get: (_, key) => {
        if (key === '__esModule') return false
        if (key === Symbol.toPrimitive || key === 'toString') return () => path
        return typeof key === 'string' ? pluginStub(`${path}.${key}`) : undefined
      }
    }
  )
}

type Answer = 'confirmed' | 'lost' | 'denied'

// The server, the file storage and the saved draft
interface StoredCandidate {
  id: string
  resume: string
}
let stored: StoredCandidate[]
let files: string[]
let savedDraft: string | undefined
/** How the server answers the next saving attempt. A lost answer belongs to a stored candidate. */
let answer: Answer
let tagQuery: Promise<never[]>
let pendingAnswer: Promise<void> | undefined

function apply (throwErrors: boolean): any {
  let id: string
  let resume: string
  let unique = false
  const operations = {
    notMatch: () => {
      unique = true
      return operations
    },
    createDoc: async (_class: unknown, _space: unknown, _data: unknown, _id: string) => {
      id = _id
    },
    createMixin: async () => {},
    addCollection: async (_class: unknown, _space: unknown, _id: unknown, _to: unknown, _name: string, data: any) => {
      resume = data.file
    },
    commit: async () => {
      if (answer === 'denied') return {}
      await pendingAnswer
      if (unique && stored.some((it) => it.id === id)) return { result: false }
      stored.push({ id, resume })
      if (answer === 'confirmed') return { result: true }
      if (throwErrors) throw new Error('Connection closed')
      return {}
    }
  }
  return operations
}

const client = {
  getHierarchy: () => ({ getAttribute: () => ({}), findAttribute: () => undefined }),
  findAll: async () => await tagQuery,
  findAllPage: async (_class: unknown, { _id }: { _id: string }) => ({ docs: stored.filter((it) => it.id === _id) }),
  apply: () => apply(false)
}

const readDraft = (): unknown => (savedDraft === undefined ? undefined : JSON.parse(savedDraft))
const draftListeners = new Set<(draft: unknown) => void>()

/** Like the local storage, which all windows share */
class DraftController {
  get = readDraft
  subscribe = (listener: (draft: unknown) => void): (() => void) => {
    listener(readDraft())
    draftListeners.add(listener)
    return () => {}
  }

  private store (draft: string | undefined): void {
    savedDraft = draft
    for (const listener of draftListeners) listener(readDraft())
  }

  save = (draft: unknown): void => {
    this.store(JSON.stringify(draft))
  }

  remove = (): void => {
    this.store(undefined)
  }
}

let ids = 0
let card: any
let confirmation: any
const modules: Record<string, unknown> = {
  'svelte/internal': {
    ...jest.requireActual('svelte/internal'),
    validate_component: (_component: unknown, name: string) => ({
      $$render: (_result: unknown, props: any, bindings: any, slots: Record<string, (props: object) => string>) => {
        if (name === 'Card') card = props
        if (name === 'EditableAvatar' && props.this === undefined) bindings.this({ createAvatar: async () => ({}) })
        for (const slot of Object.values(slots)) slot({})
        return ''
      }
    })
  },
  svelte: { createEventDispatcher: () => () => {}, onDestroy: () => {} },
  '@hcengineering/analytics': { Analytics: { handleEvent: () => {}, handleError: () => {} } },
  '@hcengineering/attachment': { __esModule: true, default: pluginStub('attachment'), AttachmentsEvents: {} },
  '@hcengineering/contact': {
    __esModule: true,
    default: pluginStub('contact'),
    AvatarType: {},
    combineName: (first: string, last: string) => `${last},${first}`,
    findContacts: async () => ({ contacts: [], channels: [] }),
    formatName: (name: string) => name
  },
  '@hcengineering/core': {
    __esModule: true,
    default: pluginStub('core'),
    fillDefaults: () => {},
    generateId: () => `id-${ids++}`,
    toIdMap: () => new Map()
  },
  '@hcengineering/platform': {
    ...jest.requireActual('@hcengineering/platform'),
    getResource: async () => async (file: { name: string }) => {
      files.push(file.name)
      return { uuid: file.name }
    },
    translate: async () => ''
  },
  '@hcengineering/presentation': {
    __esModule: true,
    default: pluginStub('presentation'),
    createQuery: () => ({ query: () => {}, unsubscribe: () => {} }),
    getClient: () => client,
    getClientWithTxErrors: () => ({ ...client, apply: () => apply(true) }),
    deleteFile: async (file: string) => {
      files = files.filter((it) => it !== file)
    },
    DraftController,
    MultipleDraftController: jest.fn(() => ({ getNext: () => 'draft' }))
  },
  '@hcengineering/recruit': { RecruitEvents: {} },
  '@hcengineering/ui': {
    addNotification: () => {},
    createFocusManager: () => ({}),
    showPopup: (_component: unknown, props: unknown) => {
      confirmation = props
    },
    themeStore: jest.requireActual('svelte/store').readable({ language: 'en' })
  },
  '../utils': { getCandidateIdentifier: () => 'TALENT-1' }
}

interface Dialog {
  save: (result: Answer) => Promise<void>
  discard: () => Promise<void>
  upload: (name: string) => Promise<void>
  changeAvatar: () => void
}

let code: string

/** Opens the dialog in a new window with its own instance of the component */
function openDialog (): Dialog {
  const exports: Record<string, any> = {}
  const form: any = {}
  // Everything that is not listed above is only rendered or used as an id
  const load = (id: string): unknown => modules[id] ?? pluginStub(id === '../plugin' ? 'recruit' : id)
  runInNewContext(code, { exports, require: load, console, JSON, form })
  exports.default.render({})
  const dialog = card
  return {
    save: async (result) => {
      answer = result
      await dialog.okAction()
    },
    discard: async () => {
      confirmation = undefined
      await dialog.onCancel()
      await confirmation?.action()
    },
    upload: async (name) => {
      await form.upload({ name })
    },
    changeAvatar: form.changeAvatar
  }
}

// Events and reactive draft updates do not run here, so the test calls the handlers and the update
const hook = `
form.upload = async (file) => {
  await createAttachment(file)
  objectChange(object, empty)
}
form.changeAvatar = () => {
  if (typeof avatarChanged === 'function') avatarChanged()
  objectChange(object, empty)
}`

beforeAll(async () => {
  const filename = join(__dirname, '../components/CreateCandidate.svelte')
  const source = await preprocess(readFileSync(filename, 'utf8'), {
    script: ({ content }) => ({
      code: transpileModule(content + hook, {
        compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
      }).outputText
    }),
    style: () => ({ code: '' })
  })
  code = transpileModule(compile(source.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText
})

let dialog: Dialog

beforeEach(async () => {
  stored = []
  files = []
  tagQuery = Promise.resolve([])
  pendingAnswer = undefined
  savedDraft = undefined
  draftListeners.clear()
  dialog = openDialog()
  await dialog.upload('resume')
})

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
}
const changeDraft = (change: object): void => {
  savedDraft = JSON.stringify({ ...(readDraft() as object), ...change })
}

describe('while the candidate is being prepared', () => {
  let finishQuery: (tags: never[]) => void
  let saving: Promise<void>

  beforeEach(async () => {
    tagQuery = new Promise((resolve) => {
      finishQuery = resolve
    })
    saving = dialog.save('confirmed')
    await tick()
  })

  afterEach(async () => {
    finishQuery([])
    await saving
    expect(stored.map((it) => it.resume)).toEqual(['resume'])
    expect(files).toEqual(['resume'])
  })

  it('does not discard the resume', async () => {
    await dialog.discard()
  })

  it('does not replace the resume', async () => {
    await dialog.upload('replacement')
  })
})

it('can be discarded without losing the resume while the answer is pending', async () => {
  let finish = (): void => {}
  pendingAnswer = new Promise((resolve) => {
    finish = resolve
  })
  const saving = dialog.save('confirmed')
  await tick()
  await dialog.discard()
  finish()
  await saving

  expect(savedDraft).toBeUndefined()
  expect(stored).toHaveLength(1)
  expect(files).toEqual(['resume'])
})

describe('after a lost answer', () => {
  beforeEach(async () => {
    await dialog.save('lost').catch(() => {})
    expect(stored).toHaveLength(1)
  })

  afterEach(() => {
    expect(stored).toHaveLength(1)
    expect(files).toEqual(['resume'])
  })

  it('keeps the resume when the draft is discarded', async () => {
    await dialog.discard()
  })

  it('keeps the resume when the reopened draft is discarded', async () => {
    await openDialog().discard()
  })

  it('does not create a second candidate when saving is repeated', async () => {
    await openDialog().save('confirmed')
    expect(savedDraft).toBeUndefined()
  })

  it('keeps a draft that was changed', async () => {
    changeDraft({ city: 'Vienna' })
    await expect(openDialog().save('confirmed')).rejects.toThrow('TalentUnconfirmed')
    expect(savedDraft).toContain('Vienna')
  })

  it('keeps a draft with a changed picture', async () => {
    dialog.changeAvatar()
    await expect(dialog.save('confirmed')).rejects.toThrow('TalentUnconfirmed')
    expect(savedDraft).toBeDefined()
  })
})

describe('with the same draft in two windows', () => {
  it.each(['lost', 'confirmed'] as const)('keeps the resume that the other window sent (%s)', async (result) => {
    const other = openDialog()
    await other.save(result).catch(() => {})
    await dialog.discard()
    expect(stored).toHaveLength(1)
    expect(files).toEqual(['resume'])
  })

  it('never reports rejected values as saved', async () => {
    const other = openDialog()
    await dialog.save('confirmed')
    await other.upload('other')

    await expect(other.save('confirmed')).rejects.toThrow('TalentUnconfirmed')
    await expect(other.save('confirmed')).rejects.toThrow('TalentUnconfirmed')
    expect(stored.map((it) => it.resume)).toEqual(['resume'])
    expect(savedDraft).toContain('other')
  })
})

it('removes a resume that was uploaded in this form and never sent', async () => {
  await dialog.discard()
  expect(files).toEqual([])
})

it('keeps the resume of a stored draft', async () => {
  // It may belong to a candidate that was sent without a trace in the draft
  await openDialog().discard()
  expect(files).toEqual(['resume'])
})

it('keeps the dialog open when the candidate is denied', async () => {
  await expect(dialog.save('denied')).rejects.toThrow('Forbidden')
  await expect(dialog.save('denied')).rejects.toThrow('Forbidden')
  expect(stored).toEqual([])

  await dialog.save('confirmed')
  expect(stored).toHaveLength(1)
})
