// SPDX-License-Identifier: EPL-2.0

import type { AvatarInfo, AvatarType, Person } from '@hcengineering/contact'
import type { Blob as PlatformBlob, Data, Ref } from '@hcengineering/core'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface CardProps {
  okAction: () => Promise<void>
}

interface ComponentBinding {
  props: Record<string, unknown>
  bindings: Record<string, (value: never) => void>
}

interface EmployeeClient {
  update: jest.Mock
  createDoc: jest.Mock
}

interface CreateEmployeeHarness {
  client: EmployeeClient
  save: () => Promise<void>
  selectAvatar: (avatar: Data<AvatarInfo>) => void
}

interface ComponentExports {
  default: (
    result: Record<string, unknown>,
    props: Record<string, unknown>,
    bindings: Record<string, unknown>,
    slots: Record<string, unknown>
  ) => string
}

let componentCode: string

beforeAll(async () => {
  const filename = 'src/components/CreateEmployee.svelte'
  const fs = jest.requireActual<{
    readFileSync: (path: string, encoding: string) => string
  }>('fs')
  const source = await preprocess(
    fs.readFileSync(filename, 'utf8'),
    {
      script: ({ content }) => ({
        code: transpileModule(content, {
          compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
        }).outputText
      }),
      style: () => ({ code: '' })
    },
    { filename }
  )
  componentCode = transpileModule(compile(source.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.CommonJS, esModuleInterop: true }
  }).outputText
})

function store (value: unknown): { subscribe: (publish: (value: unknown) => void) => () => void } {
  return {
    subscribe: (publish: (value: unknown) => void) => {
      publish(value)
      return () => {}
    }
  }
}

function existingPerson (): Person {
  return {
    _id: 'existing-person',
    _class: 'contact:class:Person',
    space: 'contact:space:Contacts',
    modifiedBy: 'core:account:System',
    modifiedOn: 1,
    name: 'Existing Person',
    city: 'Vienna',
    personUuid: 'existing-person-uuid',
    avatar: 'old-picture',
    avatarType: 'image',
    avatarProps: { color: 'blue' }
  } as unknown as Person
}

function renderCreateEmployee (existing?: Person): CreateEmployeeHarness {
  let card: CardProps | undefined
  let avatarEditor: ComponentBinding | undefined
  const inputs = new Map<unknown, ComponentBinding>()
  const client: EmployeeClient & Record<string, unknown> = {
    findOne: jest.fn(async (_class: unknown, query: { key?: string }) => {
      if (query.key !== undefined) {
        return existing === undefined ? undefined : { attachedTo: existing._id }
      }
      return existing
    }),
    getHierarchy: () => ({ hasMixin: () => false }),
    update: jest.fn().mockResolvedValue({}),
    createDoc: jest.fn().mockResolvedValue('new-person'),
    createMixin: jest.fn().mockResolvedValue({}),
    addCollection: jest.fn().mockResolvedValue({})
  }
  const accountClient = {
    ensurePerson: jest.fn().mockResolvedValue({ uuid: 'person-uuid', socialId: 'social-id' })
  }
  const sendInvite = jest.fn().mockResolvedValue(undefined)
  const internal = jest.requireActual<Record<string, unknown>>('svelte/internal')
  const dependencies: Record<string, unknown> = {
    'svelte/internal': {
      ...internal,
      validate_component: (component: unknown, name: string) => ({
        $$render: (
          _result: unknown,
          props: Record<string, unknown>,
          bindings: Record<string, (value: never) => void>,
          slots: Record<string, () => string>
        ) => {
          if (name === 'Card') {
            card = props as unknown as CardProps
          } else if (name === 'EditableAvatar') {
            avatarEditor = { props, bindings }
          } else if (name === 'EditBox') {
            inputs.set(props.placeholder, { props, bindings })
          }
          if (name === 'Card') return slots.default?.() ?? ''
          return ''
        }
      })
    },
    svelte: { createEventDispatcher: () => jest.fn() },
    '@hcengineering/analytics': { Analytics: { handleEvent: jest.fn() } },
    '@hcengineering/contact': {
      AvatarType: { COLOR: 'color', IMAGE: 'image' },
      ContactEvents: { EmployeeCreated: 'employee-created' },
      combineName: (firstName: string, lastName: string) => `${lastName},${firstName}`
    },
    '@hcengineering/core': {
      AccountRole: { User: 'User' },
      SocialIdType: { EMAIL: 'email' },
      buildSocialIdString: ({ value }: { value: string }) => `email:${value}`,
      generateId: () => 'new-person'
    },
    '@hcengineering/login': { __esModule: true, default: { function: { SendInvite: 'send-invite' } } },
    '@hcengineering/platform': { getResource: () => sendInvite },
    '@hcengineering/presentation': { Card: 'Card', getClient: () => client },
    '@hcengineering/ui': {
      Card: 'Card',
      EditBox: 'EditBox',
      FocusHandler: 'FocusHandler',
      IconInfo: 'IconInfo',
      Label: 'Label',
      createFocusManager: () => ({})
    },
    '..': { ChannelsDropdown: 'ChannelsDropdown' },
    '../plugin': {
      __esModule: true,
      default: {
        class: { Channel: 'Channel', Person: 'Person', SocialIdentity: 'SocialIdentity' },
        space: { Contacts: 'Contacts' },
        mixin: { Employee: 'Employee' },
        channelProvider: { Email: 'Email' },
        string: {
          CreateEmployee: 'CreateEmployee',
          Email: 'Email',
          PersonAlreadyExists: 'PersonAlreadyExists',
          PersonFirstNamePlaceholder: 'FirstName',
          PersonLastNamePlaceholder: 'LastName'
        }
      }
    },
    '../utils': { employeeBySocialKeyStore: store(new Map()), getAccountClient: () => accountClient },
    './EditableAvatar.svelte': 'EditableAvatar'
  }
  const exports: ComponentExports = {
    default: () => ''
  }
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  new Function('exports', 'require', componentCode)(exports, (id: string) => {
    if (!(id in dependencies)) throw new Error(`Unexpected component dependency: ${id}`)
    return dependencies[id]
  })
  exports.default({}, {}, {}, {})
  if (card === undefined) throw new Error('Card was not rendered')
  if (avatarEditor === undefined) throw new Error('Avatar editor was not rendered')
  const avatar = avatarEditor
  const firstName = inputs.get('FirstName')
  const lastName = inputs.get('LastName')
  const email = inputs.get('Email')
  if (firstName?.bindings.value === undefined || lastName?.bindings.value === undefined || email?.bindings.value === undefined) {
    throw new Error('Employee inputs were not rendered')
  }
  firstName.bindings.value('Person' as never)
  lastName.bindings.value('Test' as never)
  email.bindings.value('person@example.com' as never)
  const save = card.okAction
  return {
    client,
    save,
    selectAvatar: (info: Data<AvatarInfo>) => {
      const setEditor = avatar.bindings.this
      if (setEditor === undefined) throw new Error('Avatar editor binding was not compiled')
      setEditor({ createAvatar: async () => await Promise.resolve(info) } as never)
    }
  }
}

describe('CreateEmployee avatar persistence', () => {
  it('keeps all avatar fields out of an unchanged existing person update', async () => {
    const existing = existingPerson()
    const { client, save } = renderCreateEmployee(existing)

    await save()

    expect(client.update).toHaveBeenCalledWith(existing, {
      name: 'Test,Person',
      city: '',
      personUuid: 'person-uuid'
    })
  })

  it('stores a selected avatar on an existing person', async () => {
    const existing = existingPerson()
    const { client, save, selectAvatar } = renderCreateEmployee(existing)
    selectAvatar({
      avatar: 'new-picture' as Ref<PlatformBlob>,
      avatarType: 'image' as AvatarType,
      avatarProps: { color: 'green' }
    })

    await save()

    expect(client.update).toHaveBeenCalledWith(existing, {
      name: 'Test,Person',
      city: '',
      personUuid: 'person-uuid',
      avatar: 'new-picture',
      avatarType: 'image',
      avatarProps: { color: 'green' }
    })
  })

  it('keeps the default color avatar for a new person', async () => {
    const { client, save, selectAvatar } = renderCreateEmployee()
    selectAvatar({ avatar: null, avatarType: 'color' as AvatarType })

    await save()

    expect(client.createDoc).toHaveBeenCalledWith(
      'Person',
      'Contacts',
      {
        name: 'Test,Person',
        city: '',
        personUuid: 'person-uuid',
        avatar: null,
        avatarType: 'color',
        avatarProps: undefined
      },
      'new-person'
    )
  })
})
