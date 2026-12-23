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

/** A lost answer hides what the server did, also if it found the candidate already stored. */
type Answer = 'confirmed' | 'denied' | 'lost'
interface StoredCandidate {
  id: string
  resume: string
}

// The server and the file storage
let stored: StoredCandidate[]
let files: string[]
let tagQuery: Promise<never[]>
let answerDelay: Promise<void> | undefined
let answer: Answer

function apply (throwErrors: boolean): any {
  const candidate: any = {}
  let unique = false
  const operations = {
    notMatch: () => {
      unique = true
      return operations
    },
    createDoc: async (_class: unknown, _space: unknown, _data: unknown, id: string) => {
      candidate.id = id
    },
    createMixin: async () => {},
    addCollection: async (_class: unknown, _space: unknown, _id: unknown, _to: unknown, _name: string, data: any) => {
      candidate.resume = data.file
    },
    commit: async () => {
      const given = answer
      const result = !unique || !stored.some((it) => it.id === candidate.id)
      if (given !== 'denied' && result) stored.push(candidate)
      await answerDelay
      if (given === 'lost' && throwErrors) throw new Error('Connection closed')
      return given === 'confirmed' ? { result } : {}
    }
  }
  return operations
}

/** Browser windows keep their draft in memory and share it as JSON */
class BrowserWindow {
  draft: any
  listeners: Array<(draft: any) => void> = []

  set (draft: any): void {
    for (const window of windows) {
      window.draft = window === this || draft === undefined ? draft : JSON.parse(JSON.stringify(draft))
      for (const listener of window.listeners) listener(window.draft)
    }
  }
}
let windows: BrowserWindow[]

function openWindow (): BrowserWindow {
  const window = new BrowserWindow()
  window.draft = windows[0]?.draft === undefined ? undefined : JSON.parse(JSON.stringify(windows[0].draft))
  windows.push(window)
  return window
}

interface Dialog {
  save: (result: Answer) => Promise<void>
  discard: () => Promise<void>
  upload: (name: string) => Promise<void>
  edit: (change: object) => void
}

let code: string
let ids = 0

/** Opens the real form, with the children, the server and the draft storage replaced */
function openDialog (window: BrowserWindow): Dialog {
  let card: any
  let confirmation: any
  const client = {
    getHierarchy: () => ({ getAttribute: () => ({}), findAttribute: () => undefined }),
    findAll: async () => await tagQuery,
    apply: () => apply(false)
  }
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
      getClientWithTxErrors: () => ({ apply: () => apply(true) }),
      deleteFile: async (file: string) => {
        files = files.filter((it) => it !== file)
      },
      DraftController: class {
        get = (): any => window.draft
        subscribe = (listener: (draft: any) => void): (() => void) => {
          listener(window.draft)
          window.listeners.push(listener)
          return () => {}
        }

        // An empty form removes the draft
        save = (draft: any): void => {
          window.set(draft.resumeUuid === undefined ? undefined : draft)
        }

        remove = (): void => {
          window.set(undefined)
        }

        removeIfUnchanged = (isUnchanged: (draft: any) => boolean): boolean => {
          const remove = isUnchanged(window.draft)
          if (remove) window.set(undefined)
          return remove
        }
      },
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
  const exports: Record<string, any> = {}
  const form: any = {}
  // Everything else is only rendered or used as an id
  const load = (id: string): unknown => modules[id] ?? pluginStub(id === '../plugin' ? 'recruit' : id)
  runInNewContext(code, { exports, require: load, console, JSON, form })
  exports.default.render({})
  return {
    save: async (result) => {
      answer = result
      const id = form.id()
      try {
        await card.okAction()
      } finally {
        // The reactive draft update runs if the form was reset
        if (form.id() !== id) form.edit({})
      }
    },
    discard: async () => {
      await card.onCancel()
      await confirmation?.action()
    },
    upload: async (name) => {
      await form.upload({ name })
      form.edit({})
    },
    edit: form.edit
  }
}

// Page events and reactive draft updates do not run here, so the test calls the handler and the update
const hook = `
form.id = () => object._id
form.upload = createAttachment
form.edit = (change) => {
  Object.assign(object, change)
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

let first: BrowserWindow
let dialog: Dialog

beforeEach(async () => {
  stored = []
  files = []
  windows = []
  tagQuery = Promise.resolve([])
  answerDelay = undefined
  first = openWindow()
  dialog = openDialog(first)
  await dialog.upload('resume')
})

const draftText = (): string => JSON.stringify(first.draft) ?? ''

/** Starts an action and stops it where it waits for `promise` */
async function pause (
  hold: (promise: Promise<any>) => void,
  action: () => Promise<void>
): Promise<() => Promise<unknown>> {
  let release = (_value: never[]): void => {}
  hold(
    new Promise((resolve) => {
      release = resolve
    })
  )
  const running = action().catch((err: Error) => err.message)
  await new Promise((resolve) => setImmediate(resolve))
  return async () => {
    release([])
    return await running
  }
}
const holdPreparation = (promise: Promise<never[]>): void => {
  tagQuery = promise
}
const holdAnswer = (promise: Promise<void>): void => {
  answerDelay = promise
}

it('removes the draft after a confirmed save', async () => {
  await dialog.save('confirmed')
  expect(stored).toHaveLength(1)
  expect(first.draft).toBeUndefined()
})

it('keeps an uploaded resume when the draft is discarded', async () => {
  await dialog.discard()
  expect(first.draft).toBeUndefined()
  expect(files).toEqual(['resume'])
})

it.each(['this', 'another'])('does not break a save when %s window discards the draft meanwhile', async (place) => {
  const other = openDialog(openWindow())
  const finish = await pause(holdPreparation, async () => {
    await other.save('confirmed')
  })
  await (place === 'this' ? other : dialog).discard()
  await finish()

  expect(stored.map((it) => it.resume)).toEqual(['resume'])
  expect(files).toEqual(['resume'])
})

it.each(['confirmed', 'denied', 'conflict'])(
  'keeps changes made after reopening when the late answer is %s',
  async (late) => {
    if (late === 'conflict') {
      await openDialog(openWindow())
        .save('lost')
        .catch(() => {})
    }
    const finish = await pause(holdAnswer, async () => {
      await dialog.save(late === 'denied' ? 'denied' : 'confirmed')
    })
    openDialog(first).edit({ city: 'Vienna' })
    await finish()

    expect(draftText()).toContain('Vienna')
    expect(stored).toHaveLength(late === 'denied' ? 0 : 1)
  }
)

it('keeps the changes of another window when the save is confirmed', async () => {
  const other = openDialog(openWindow())
  const finish = await pause(holdAnswer, async () => {
    await dialog.save('confirmed')
  })
  other.edit({ city: 'Vienna' })
  await finish()
  expect(draftText()).toContain('Vienna')
})

it('stays open with changes made while the save is pending', async () => {
  const finish = await pause(holdAnswer, async () => {
    await dialog.save('confirmed')
  })
  dialog.edit({ city: 'Vienna' })
  expect(await finish()).toContain('TalentAlreadySaved')
  expect(draftText()).toContain('Vienna')
})

it('asks to check the talent when a save is repeated after a lost answer', async () => {
  await dialog.save('lost').catch(() => {})
  await expect(openDialog(first).save('confirmed')).rejects.toThrow('TalentAlreadySaved')
  expect(stored).toHaveLength(1)
  expect(draftText()).toContain('resume')
})

it('does not take the save of another window for its own', async () => {
  const other = openDialog(openWindow())
  await dialog.save('confirmed')
  await other.upload('other')
  await other.save('lost').catch(() => {})

  await expect(openDialog(windows[1]).save('confirmed')).rejects.toThrow('TalentAlreadySaved')
  expect(stored.map((it) => it.resume)).toEqual(['resume'])
  expect(draftText()).toContain('other')
})

it('stays open when the candidate is denied', async () => {
  await expect(dialog.save('denied')).rejects.toThrow('Forbidden')
  expect(draftText()).toContain('resume')

  await dialog.save('confirmed')
  expect(stored).toHaveLength(1)
})
