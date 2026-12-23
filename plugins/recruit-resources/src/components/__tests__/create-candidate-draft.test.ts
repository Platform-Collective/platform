/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import * as ts from 'typescript'
import presentation from '@hcengineering/presentation/src/plugin'

interface CandidateTestDraft {
  _id: string
  city: string
  avatar?: Blob
}

type DraftComparer = (value: CandidateTestDraft | undefined) => boolean

interface TestDraftController<T> {
  get: () => T | undefined
  save: (object: T) => void
  removeIfUnchanged: (isUnchanged: (value: T | undefined) => boolean) => boolean
}

interface TestDraftsModule {
  DraftController: new <T>(id: string | undefined, parentId?: string) => TestDraftController<T>
}

interface DraftWindow {
  drafts: TestDraftsModule
}

jest.mock('@hcengineering/ui', () => ({
  fetchMetadataLocalStorage: (id: string): unknown => {
    const value = localStorage.getItem(id)
    if (value === null) return null
    const parsed: unknown = JSON.parse(value)
    return parsed
  },
  setMetadataLocalStorage: (id: string, value: unknown): void => {
    if (value == null) {
      localStorage.removeItem(id)
    } else {
      localStorage.setItem(id, typeof value === 'string' ? value : JSON.stringify(value))
    }
  }
}))

const source = readFileSync(join(__dirname, '..', 'CreateCandidate.svelte'), 'utf8')
const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1]
if (script === undefined) throw new Error('Candidate form script not found')
const ast = ts.createSourceFile('candidate.ts', script, ts.ScriptTarget.Latest, true)
const comparer = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'draftComparer')
if (comparer === undefined) throw new Error('Candidate draft comparer not found')
const code = ts.transpileModule(`${comparer.getText(ast)}\nmodule.exports = draftComparer()`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText

function createComparer (object: CandidateTestDraft): DraftComparer {
  const module: { exports: DraftComparer | undefined } = { exports: undefined }
  runInNewContext(code, { module, object })
  if (module.exports === undefined) throw new Error('Candidate draft comparer was not exported')
  return module.exports
}

function openDraftWindow (): DraftWindow {
  const addEventListener = jest.spyOn(window, 'addEventListener').mockImplementation(() => {})
  const loaded: TestDraftsModule[] = []
  try {
    jest.isolateModules(() => {
      loaded.push(jest.requireActual<TestDraftsModule>('@hcengineering/presentation/src/drafts'))
    })
  } finally {
    addEventListener.mockRestore()
  }
  return { drafts: loaded[0] }
}

function createDraft (): CandidateTestDraft {
  return {
    _id: 'candidate',
    city: 'Berlin',
    avatar: new Blob(['first'], { type: 'image/png' })
  }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  jest.restoreAllMocks()
})

it('removes an unchanged draft with an avatar and its parent reference after saving', () => {
  const windowA = openDraftWindow()
  const object = createDraft()
  const candidate = new windowA.drafts.DraftController<CandidateTestDraft>('candidate', 'recruit:mixin:Candidate')
  candidate.save(object)
  const isUnchanged = createComparer(object)

  expect(candidate.removeIfUnchanged(isUnchanged)).toBe(true)

  const reopened = openDraftWindow()
  expect(new reopened.drafts.DraftController<CandidateTestDraft>('candidate').get()).toBeUndefined()
  expect(new reopened.drafts.DraftController<string[]>('recruit:mixin:Candidate').get()).toEqual([])
})

it('keeps the draft when the avatar is replaced while saving', () => {
  const windowA = openDraftWindow()
  const object = createDraft()
  const candidate = new windowA.drafts.DraftController<CandidateTestDraft>('candidate', 'recruit:mixin:Candidate')
  candidate.save(object)
  const isUnchanged = createComparer(object)
  object.avatar = new Blob(['second'], { type: 'image/png' })

  expect(candidate.removeIfUnchanged(isUnchanged)).toBe(false)

  const reopened = openDraftWindow()
  expect(new reopened.drafts.DraftController<CandidateTestDraft>('candidate').get()).toEqual({
    _id: 'candidate',
    city: 'Berlin',
    avatar: {}
  })
  expect(new reopened.drafts.DraftController<string[]>('recruit:mixin:Candidate').get()).toEqual(['candidate'])
})

it('keeps changes saved by another window while saving', () => {
  const windowA = openDraftWindow()
  const object = createDraft()
  const candidateA = new windowA.drafts.DraftController<CandidateTestDraft>('candidate', 'recruit:mixin:Candidate')
  candidateA.save(object)
  const isUnchanged = createComparer(object)

  const windowB = openDraftWindow()
  const candidateB = new windowB.drafts.DraftController<CandidateTestDraft>('candidate', 'recruit:mixin:Candidate')
  const changed = candidateB.get()
  if (changed === undefined) throw new Error('Draft was not persisted')
  changed.city = 'Vienna'
  candidateB.save(changed)

  expect(candidateA.removeIfUnchanged(isUnchanged)).toBe(false)

  const reopened = openDraftWindow()
  expect(new reopened.drafts.DraftController<CandidateTestDraft>('candidate').get()).toEqual({
    _id: 'candidate',
    city: 'Vienna',
    avatar: {}
  })
  expect(new reopened.drafts.DraftController<string[]>('recruit:mixin:Candidate').get()).toEqual(['candidate'])
})
