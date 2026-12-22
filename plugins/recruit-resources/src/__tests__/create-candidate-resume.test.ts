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

class DraftController {
  private publish = (_draft: unknown): void => {}
  get = (): unknown => (savedDraft === undefined ? undefined : JSON.parse(savedDraft))
  subscribe = (publish: (draft: unknown) => void): (() => void) => {
    this.publish = publish
    publish(this.get())
    return () => {}
  }

  save = (draft: unknown): void => {
    savedDraft = JSON.stringify(draft)
    this.publish(draft)
  }

  remove = (): void => {
    savedDraft = undefined
    this.publish(undefined)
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

let openDialog: () => void
let upload: (name: string) => Promise<void>

// The file input and the reactive draft update do not run here, so the test calls the handler and the update
const uploadHook = `
form.upload = async (file) => {
  await createAttachment(file)
  objectChange(object, empty)
}`

beforeAll(async () => {
  const filename = join(__dirname, '../components/CreateCandidate.svelte')
  const source = await preprocess(readFileSync(filename, 'utf8'), {
    script: ({ content, attributes }) => ({
      code: transpileModule(attributes.context === 'module' ? content : content + uploadHook, {
        compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
      }).outputText
    }),
    style: () => ({ code: '' })
  })
  const code = transpileModule(compile(source.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText
  const exports: Record<string, any> = {}
  // Everything that is not listed above is only rendered or used as an id
  const load = (id: string): unknown => modules[id] ?? pluginStub(id === '../plugin' ? 'recruit' : id)
  const form: { upload?: (file: { name: string }) => Promise<void> } = {}
  runInNewContext(code, { exports, require: load, console, JSON, form })
  upload = async (name) => await form.upload?.({ name })
  openDialog = () => exports.default.render({})
})

const save = async (result: Answer): Promise<void> => {
  answer = result
  await card.okAction()
}
const discard = async (): Promise<void> => {
  confirmation = undefined
  await card.onCancel()
  await confirmation?.action()
}

beforeEach(async () => {
  stored = []
  files = []
  tagQuery = Promise.resolve([])
  const form = { firstName: 'Jane', lastName: 'Doe', channels: [], skills: [] }
  savedDraft = JSON.stringify({ _id: 'candidate', ...form })
  openDialog()
  await upload('resume')
})

describe('while the candidate is being saved', () => {
  let finishQuery: (tags: never[]) => void
  let saving: Promise<void>

  beforeEach(async () => {
    tagQuery = new Promise((resolve) => {
      finishQuery = resolve
    })
    saving = save('confirmed')
    await new Promise((resolve) => setImmediate(resolve))
  })

  afterEach(async () => {
    finishQuery([])
    await saving
    expect(stored.map((it) => it.resume)).toEqual(['resume'])
    expect(files).toEqual(['resume'])
  })

  it('does not discard the resume', async () => {
    await discard()
  })

  it('does not replace the resume', async () => {
    await upload('replacement')
  })
})

it.each(['open', 'reopened'])('keeps the resume when the %s draft is discarded after a lost answer', async (dialog) => {
  await save('lost').catch(() => {})
  if (dialog === 'reopened') openDialog()
  await discard()

  expect(stored).toHaveLength(1)
  expect(files).toEqual(['resume'])
})

it('does not create a second candidate when saving is repeated after a lost answer', async () => {
  await save('lost').catch(() => {})
  openDialog()
  await save('confirmed')

  expect(stored).toHaveLength(1)
  expect(savedDraft).toBeUndefined()
})

it('keeps a draft that was changed after the lost answer', async () => {
  await save('lost').catch(() => {})
  savedDraft = JSON.stringify({ ...JSON.parse(savedDraft as string), city: 'Vienna' })
  openDialog()

  await expect(save('confirmed')).rejects.toThrow('TalentUnconfirmed')
  expect(stored).toHaveLength(1)
  expect(savedDraft).toContain('Vienna')
})

it('removes a resume that was uploaded in this session and never sent', async () => {
  await discard()
  expect(files).toEqual([])
})

it('keeps the resume of a draft from an earlier session', async () => {
  // It may belong to a candidate that was sent without a trace in the draft
  files = ['earlier']
  savedDraft = JSON.stringify({ ...JSON.parse(savedDraft as string), resumeUuid: 'earlier' })
  openDialog()
  await discard()
  expect(files).toEqual(['earlier'])
})

it('reports a denied candidate and removes its resume when the draft is discarded', async () => {
  await expect(save('denied')).rejects.toThrow('Forbidden')
  await discard()

  expect(stored).toEqual([])
  expect(files).toEqual([])
})
