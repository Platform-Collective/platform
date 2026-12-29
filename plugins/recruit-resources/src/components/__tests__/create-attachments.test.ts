/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import type presentationPlugin from '@hcengineering/presentation/src/plugin'
import { tick, type ComponentConstructorOptions, type SvelteComponent } from 'svelte'
import { writable } from 'svelte/store'

type Dialog = SvelteComponent<Record<string, unknown>, { close: CustomEvent<string | undefined> }>
type DialogConstructor = new (options: ComponentConstructorOptions<Record<string, unknown>>) => Dialog

function component (path: string): DialogConstructor {
  return jest.requireActual<{ default: DialogConstructor }>(path).default
}

const presentationPath = '../../../../../packages/presentation/src'
const attachmentPath = '../../../../attachment-resources/src'
const categoryPath = '../../../../controlled-documents-resources/src/components'
const productPath = '../../../../products-resources/src/components/product'
const planPath = '../../../../test-management-resources/src/components/test-plan'

const commit = jest.fn<Promise<{ result: boolean }>, []>()
const createDoc = jest.fn(async (_class: string, _space: string, _data: object, id?: string) => id ?? 'version')
const addCollection = jest.fn<Promise<void>, unknown[]>().mockResolvedValue(undefined)
const createMixin = jest.fn<Promise<void>, unknown[]>().mockResolvedValue(undefined)
const addTemplateIssue = jest.fn<Promise<void>, unknown[]>().mockResolvedValue(undefined)
const deleteFile = jest.fn()
const setPlatformStatus = jest.fn<Promise<void>, [Status]>().mockResolvedValue(undefined)
const apply = jest.fn(() => ({ createDoc, addCollection, createMixin, commit }))
const typeStore = writable(new Map<string, { _id: string, targetClass: string, members?: string[] }>())
const selectedTypeStore = writable('vacancy-type')
let issueTemplates: object[]
let ids: number
let mounted: Dialog | undefined

const mockSlots = (): object => ({ __esModule: true, default: component('./fixtures/DialogSlots.svelte') })

beforeAll(() => {
  const slots = component('./fixtures/DialogSlots.svelte')
  const field = component('./fixtures/DialogField.svelte')
  const button = component('./fixtures/DialogButton.svelte')
  const memberEditor = component('./fixtures/VacancyMembers.svelte')
  const deviceInfo = writable({ isMobile: false, isPortrait: false })
  const core = jest.requireActual<object>('@hcengineering/core')
  const task = jest.requireActual<object>('@hcengineering/task')

  jest.doMock('@hcengineering/core', () => ({
    __esModule: true,
    ...core,
    fillDefaults: jest.fn(),
    generateId: () => `id-${++ids}`,
    getCurrentAccount: () => ({ uuid: 'creator', primarySocialId: 'creator-social-id' }),
    hasAccountRole: () => true
  }))
  jest.doMock('@hcengineering/platform', () => ({
    __esModule: true,
    ...jest.requireActual<object>('@hcengineering/platform'),
    setPlatformStatus
  }))
  jest.doMock('@hcengineering/analytics', () => ({ Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } }))
  jest.doMock('@hcengineering/ui', () => ({
    __esModule: true,
    default: { string: {} },
    Button: button,
    ModernButton: button,
    EditBox: field,
    Status: component('./fixtures/DialogStatus.svelte'),
    Component: slots,
    DropdownLabelsIntl: slots,
    FocusHandler: slots,
    Label: slots,
    Scroller: slots,
    deviceOptionsStore: deviceInfo,
    getFocusManager: jest.fn(),
    createFocusManager: jest.fn(),
    resizeObserver: jest.fn(),
    tooltip: jest.fn(),
    getColorNumberByText: () => 0,
    getPlatformColorDef: () => ({ color: 'gray' }),
    themeStore: writable({ dark: false }),
    showPopup: (_component: unknown, _props: unknown, _position: unknown, accept: (ok: boolean) => void) => {
      accept(true)
    }
  }))
  jest.doMock('@hcengineering/contact-resources', () => ({
    AccountArrayEditor: memberEditor,
    EmployeeBox: slots,
    ExpandRightDouble: slots,
    UserBox: slots,
    employeeRefByAccountUuidStore: writable(new Map()),
    getAnonymousRefs: () => []
  }))
  jest.doMock('@hcengineering/task-resources', () => ({ selectedTypeStore, typeStore, TaskKindSelector: field }))
  jest.doMock('@hcengineering/task', () => ({
    __esModule: true,
    ...task,
    getStates: () => [{ _id: 'state', name: 'Initial' }]
  }))
  jest.doMock('@hcengineering/view-resources', () => ({
    IconPicker: slots,
    SpaceTypeSelector: slots,
    statusStore: writable({ byId: new Map() })
  }))
  jest.doMock('@hcengineering/panel', () => ({ Panel: slots }))
  jest.doMock('@hcengineering/text', () => ({ EmptyMarkup: '', isEmptyMarkup: (markup: string) => markup === '' }))
  jest.doMock('@hcengineering/text-editor-resources', () => ({ StyledTextBox: slots }))
  jest.doMock('../../../../uploader', () => ({
    uploadFiles: async (
      files: FileList,
      options: { onFileUploaded: (data: { uuid: string, name: string, file: File }) => Promise<void> }
    ) => {
      const file = files[0]
      await options.onFileUploaded({ uuid: 'uploaded-blob', name: file.name, file })
    }
  }))
  jest.doMock('@hcengineering/attachment-resources', () => ({
    AttachmentPresenter: slots,
    AttachmentStyledBox: component(`${attachmentPath}/components/AttachmentStyledBox.svelte`)
  }))
  jest.doMock(`${attachmentPath}/components/AttachmentsGrid.svelte`, mockSlots)
  jest.doMock('@hcengineering/presentation', () => {
    const client = {
      apply,
      getHierarchy: () => ({
        getAttribute: () => ({ name: 'label' }),
        getClass: () => ({}),
        as: () => undefined,
        hasMixin: () => true
      }),
      findOne: async () => ({ _id: 'fixture' }),
      findAll: async () => [],
      update: async () => ({ object: { sequence: 1 } }),
      updateDoc: async () => ({ object: { sequence: 1 } }),
      getModel: () => ({ findOne: async () => ({ targetClass: 'product-mixin' }) }),
      createMixin,
      addCollection: addTemplateIssue
    }
    return {
      __esModule: true,
      ...jest.requireActual<object>(`${presentationPath}/createRetry`),
      ...jest.requireActual<object>(`${presentationPath}/plugin`),
      get Card () {
        return component(`${presentationPath}/components/Card.svelte`)
      },
      ActionContext: slots,
      MessageBox: slots,
      InlineAttributeBar: slots,
      SpaceSelect: slots,
      StatusControl: slots,
      getClient: () => client,
      getClientWithTxErrors: () => client,
      deleteFile,
      DraftController: { remove: jest.fn() },
      draftsStore: writable({}),
      createQuery: () => ({
        query: (cls: string, _query: object, receive: (result: object[]) => void) => {
          if (cls.endsWith(':class:IssueTemplate')) receive(issueTemplates)
          else if (cls.endsWith(':class:ProjectType')) receive([{ _id: 'vacancy-type' }])
          else receive([])
        },
        unsubscribe: jest.fn()
      })
    }
  })
  jest.doMock('../../utils', () => ({ getSequenceId: () => 'VAC-1', getCandidateIdentifier: () => 'TALENT-1' }))
  jest.doMock('../CandidateCard.svelte', mockSlots)
  jest.doMock('../VacancyCard.svelte', mockSlots)
  jest.doMock('../VacancyOrgPresenter.svelte', mockSlots)
  jest.doMock(`${planPath}/NewTestPlanAside.svelte`, mockSlots)
  jest.doMock(`${planPath}/../test-case/TestCaseSelector.svelte`, mockSlots)
  jest.doMock(`${planPath}/../../navigation`, () => ({ getProjectFromLocation: () => 'test-project' }))
})

beforeEach(() => {
  jest.clearAllMocks()
  commit.mockReset().mockResolvedValue({ result: true })
  createMixin.mockReset().mockResolvedValue(undefined)
  addTemplateIssue.mockReset().mockResolvedValue(undefined)
  issueTemplates = []
  setVacancyDefaults()
  ids = 0
})

afterEach(() => {
  mounted?.$destroy()
  mounted = undefined
})

function setVacancyDefaults (members?: string[]): void {
  typeStore.set(new Map([['vacancy-type', { _id: 'vacancy-type', targetClass: 'vacancy-mixin', members }]]))
}

function element<T extends HTMLElement> (selector: string): T {
  const found = document.querySelector<T>(selector)
  if (found === null) throw new Error(`Missing dialog element: ${selector}`)
  return found
}

function input (selector: string, value: string): void {
  const field = element<HTMLInputElement>(selector)
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

const dialogs = [
  {
    title: 'application',
    path: '../CreateApplication.svelte',
    props: { space: 'vacancy', candidate: 'candidate', assignee: 'employee' }
  },
  { title: 'vacancy', path: '../CreateVacancy.svelte' },
  { title: 'document category', path: `${categoryPath}/CreateDocumentCategory.svelte` },
  { title: 'product', path: `${productPath}/CreateProduct.svelte` },
  {
    title: 'test plan',
    path: `${planPath}/NewTestPlanPanel.svelte`,
    props: { testCases: [{ _id: 'case', attachedTo: 'suite' }] }
  }
]

async function mountDialog ({ title, path, props }: (typeof dialogs)[number]): Promise<{
  save: HTMLButtonElement
  closed: jest.Mock
}> {
  const Dialog = component(path)
  mounted = new Dialog({ target: document.body, props })
  const closed = jest.fn()
  mounted.$on('close', (event) => closed(event.detail))
  if (title === 'application') input('input[data-class]', 'application-kind')
  else input('input:not([type="file"])', 'First title')
  await settle()
  const save = Array.from(document.querySelectorAll('button')).find(({ textContent }) =>
    /:(Create|Save)$/.test(textContent ?? '')
  )
  if (save === undefined) throw new Error('Save button is missing')
  expect(save.disabled).toBe(false)
  return { save, closed }
}

async function attachFile (): Promise<void> {
  const file = element<HTMLInputElement>('input[type=file]')
  Object.defineProperty(file, 'files', { value: [new File(['data'], 'notes.txt')] })
  file.dispatchEvent(new Event('change'))
  await settle()
}

function shownStatus (): unknown {
  return document.querySelector('[role=alert]')?.textContent?.trim() ?? setPlatformStatus.mock.lastCall?.[0]?.code
}

describe.each(dialogs)('$title creation', (dialog) => {
  it.each([platform.status.Forbidden, platform.status.Unauthorized, platform.status.BadRequest])(
    'keeps the form and upload after %s so the user can retry',
    async (code) => {
      commit.mockRejectedValueOnce(new PlatformError(new Status(Severity.ERROR, code, {})))
      const { save, closed } = await mountDialog(dialog)
      await attachFile()
      save.click()
      await settle()
      expect(commit).toHaveBeenCalledTimes(1)
      expect(shownStatus()).toBe(code)
      expect(closed).not.toHaveBeenCalled()
      expect(save.disabled).toBe(false)
      if (dialog.title !== 'application') {
        expect(element<HTMLInputElement>('input:not([type="file"])').value).toBe('First title')
      }
      save.click()
      await settle()

      expect(commit).toHaveBeenCalledTimes(2)
      const attachments = addCollection.mock.calls.filter((args) => args[4] === 'attachments')
      expect(attachments).toHaveLength(2)
      expect(attachments[1]).toEqual(attachments[0])
      expect(deleteFile).not.toHaveBeenCalled()
    }
  )

  it('keeps the upload on close and blocks another save after a lost response', async () => {
    const { default: presentation } = jest.requireActual<{ default: typeof presentationPlugin }>(
      `${presentationPath}/plugin`
    )
    commit.mockRejectedValueOnce(new Error('Connection lost after write'))
    const { save, closed } = await mountDialog(dialog)
    await attachFile()
    save.click()
    await settle()

    expect(commit).toHaveBeenCalledTimes(1)
    expect(save.disabled).toBe(true)
    expect(shownStatus()).toBe(presentation.status.CreateOutcomeUnknown)
    save.click()
    element<HTMLButtonElement>(dialog.title === 'test plan' ? '#panel-close' : '#card-close').click()
    await settle()
    expect(closed).toHaveBeenCalledTimes(1)
    mounted?.$destroy()
    mounted = undefined
    expect(commit).toHaveBeenCalledTimes(1)
    expect(deleteFile).not.toHaveBeenCalled()
  })

  it('keeps the upload when destroyed during a pending write', async () => {
    const { promise, resolve } = Promise.withResolvers<{ result: boolean }>()
    commit.mockReturnValueOnce(promise)
    const { save } = await mountDialog(dialog)
    await attachFile()
    save.click()
    await settle()
    expect(commit).toHaveBeenCalledTimes(1)

    mounted?.$destroy()
    mounted = undefined
    resolve({ result: true })
    await settle()
    expect(deleteFile).not.toHaveBeenCalled()
  })
})

describe('vacancy', () => {
  const vacancy = dialogs[1]
  const memberInput = 'input[aria-label$=":Members"]'

  it.each([[['creator', 'peer']], [['peer']], [[]]])(
    'persists explicitly selected members %j after defaults change',
    async (members) => {
      setVacancyDefaults(['template-member'])
      const { save } = await mountDialog(vacancy)
      input(memberInput, 'previous-selection')
      input(memberInput, members.join(','))
      setVacancyDefaults(['other-template-member'])
      await tick()
      save.click()
      await settle()

      expect(createDoc).toHaveBeenCalledWith(
        expect.stringMatching(/:class:Vacancy$/),
        expect.any(String),
        expect.objectContaining({ members, owners: ['creator'] }),
        'id-1'
      )
    }
  )

  it.each([
    [undefined, ['creator']],
    [[], ['creator']],
    [['template-member'], ['template-member']]
  ])('persists untouched defaults %j', async (defaults, members) => {
    setVacancyDefaults(defaults)
    const { save } = await mountDialog(vacancy)
    save.click()
    await settle()
    expect(createDoc.mock.lastCall?.[2]).toEqual(expect.objectContaining({ members }))
  })

  it.each(['roles', 'template tasks'])('reports that the vacancy exists when %s fail after commit', async (step) => {
    if (step === 'roles') {
      createMixin.mockRejectedValueOnce(new Error('Role write failed'))
    } else {
      issueTemplates = [{ space: 'project', title: 'Template task', description: '', children: [] }]
      addTemplateIssue.mockRejectedValueOnce(new Error('Task write failed'))
    }
    const { save, closed } = await mountDialog(vacancy)
    save.click()
    await settle()

    expect(commit).toHaveBeenCalledTimes(1)
    expect(closed).toHaveBeenCalledWith('id-1')
    expect(setPlatformStatus).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'recruit:status:VacancySetupIncomplete' })
    )
    save.click()
    expect(commit).toHaveBeenCalledTimes(1)
  })
})
