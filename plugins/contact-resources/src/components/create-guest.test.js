// SPDX-License-Identifier: EPL-2.0

const { readFileSync } = require('fs')
const { join } = require('path')
const { runInNewContext } = require('vm')
const ts = require('typescript')

const source = readFileSync(join(__dirname, 'CreateGuest.svelte'), 'utf8')
const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1]
if (script === undefined) throw new Error('Guest form script not found')
const ast = ts.createSourceFile('guest.ts', script, ts.ScriptTarget.Latest, true)
const create = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'createGuest')
if (create === undefined) throw new Error('Guest creation function not found')
const code = ts.transpileModule(`${create.getText(ast)}\nmodule.exports = createGuest`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText

function prepareSave () {
  const existingPerson = {
    _id: 'existing-person',
    name: 'Existing Person',
    city: 'Vienna',
    avatar: 'old-picture',
    avatarType: 'image'
  }
  const update = jest.fn().mockResolvedValue({})
  const client = {
    findOne: jest.fn(async (_class) =>
      _class === 'social-identity' ? { attachedTo: existingPerson._id } : existingPerson
    ),
    getHierarchy: () => ({ hasMixin: () => false }),
    update,
    createMixin: jest.fn().mockResolvedValue({}),
    addCollection: jest.fn().mockResolvedValue({})
  }
  const module = { exports: {} }
  runInNewContext(code, {
    module,
    changeEmail: jest.fn(),
    email: '<EMAIL>',
    buildSocialIdString: () => 'EMAIL:<EMAIL>',
    client,
    accountClient: {
      ensurePerson: async () => ({ uuid: 'person-uuid', socialId: 'social-id' })
    },
    firstName: 'Jane',
    lastName: 'Doe',
    combineName: () => 'Doe,Jane',
    contact: {
      class: { SocialIdentity: 'social-identity', Person: 'person', Channel: 'channel' },
      space: { Contacts: 'contacts' },
      mixin: { Employee: 'employee' }
    },
    SocialIdType: { EMAIL: 'EMAIL' },
    AccountRole: { Guest: 'Guest' },
    getResource: async () => jest.fn().mockResolvedValue(undefined),
    login: { function: { SendInvite: 'send-invite' } },
    channels: [],
    onCreate: undefined,
    Analytics: { handleEvent: jest.fn() },
    ContactEvents: { PersonCreated: 'person-created' },
    id: 'new-person',
    dispatch: jest.fn()
  })
  return { existingPerson, update, save: module.exports }
}

describe('CreateGuest person persistence', () => {
  it('keeps the city of an existing person', async () => {
    const { existingPerson, update, save } = prepareSave()

    await save()

    expect(update).toHaveBeenCalledWith(existingPerson, {
      name: 'Doe,Jane',
      personUuid: 'person-uuid'
    })
  })
})
