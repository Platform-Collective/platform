// SPDX-License-Identifier: EPL-2.0

const { resolve } = require('node:path')
const esbuild = require('esbuild')
const sveltePlugin = require('esbuild-svelte')
const sveltePreprocess = require('svelte-preprocess')

const root = resolve(__dirname, '..')
const source = resolve(root, 'src')
const tests = resolve(source, '__tests__')
const emptyComponent = resolve(tests, 'MessageTestEmpty.svelte')
const ui = resolve(__dirname, 'ui.ts')

const virtualModules = {
  actions: `
    import { getEmbeddedLabel } from '@hcengineering/platform'
    export async function getMessageActions () {
      return [
        { _id: 'add-reaction', label: getEmbeddedLabel('Add reaction'), action: 'add-reaction' },
        { _id: 'reply', label: getEmbeddedLabel('Reply'), action: 'reply', menu: true }
      ]
    }
    export async function showOriginalMessage () {}
    export async function translateMessage () {}
  `,
  stores: `
    import { writable } from 'svelte/store'
    export const messageEditingStore = writable(undefined)
    export const threadCreateMessageStore = writable(undefined)
    export const translateToStore = writable(undefined)
    export const dontTranslateStore = writable([])
    export const translateMessagesStore = writable([])
    export const showOriginalMessagesStore = writable([])
    export const isMessageTranslated = () => false
    export const isMessageOriginalShown = () => false
  `,
  plugin: `
    export default {
      messageAction: { ShowOriginalMessage: 'show-original', TranslateMessage: 'translate' },
      string: {}
    }
  `,
  contact: `
    import { readable } from 'svelte/store'
    import Empty from ${JSON.stringify(emptyComponent)}
    export const Avatar = Empty
    export const PersonPreviewProvider = Empty
    export const employeeByPersonIdStore = readable(new Map())
    export async function getPersonByPersonId () { return undefined }
  `,
  view: `
    import { getEmbeddedLabel } from '@hcengineering/platform'
    export default { string: { MoreActions: getEmbeddedLabel('More actions') } }
  `,
  platform: `
    function labelText (label) {
      const parts = label.split(':')
      return parts[0] === 'embedded' ? parts.slice(2).join(':') : label
    }
    export function getEmbeddedLabel (label) { return 'embedded:embedded:' + label }
    export function translateCB (label, params, language, resolve) { resolve(labelText(label)) }
    export async function translate (label) { return labelText(label) }
    export function getMetadata () { return undefined }
    export function setMetadata () {}
    export async function getResource (resource) {
      return async () => { document.body.dataset.lastAction = resource }
    }
    export function plugin (id, namespaces) {
      for (const [section, values] of Object.entries(namespaces)) {
        for (const key of Object.keys(values)) {
          if (typeof values[key] === 'string') values[key] = id + ':' + section + ':' + key
        }
      }
      return namespaces
    }
  `,
  core: `
    let nextId = 0
    export function generateId () { return 'fixture-' + (++nextId) }
  `,
  analytics: `
    export const Analytics = { handleError: (error) => { throw error } }
  `,
  contactModel: `
    export function formatName (name) { return name }
  `,
  communicationTypes: `
    export const MessageType = { Text: 'text', Activity: 'activity' }
  `
}

function virtual (name) {
  return { path: name, namespace: 'message-actions-fixture' }
}

const fixtureAliases = {
  name: 'message-actions-fixture-aliases',
  setup (build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.path === '@hcengineering/ui') return { path: ui }
      if (args.path === '@hcengineering/theme') return { path: resolve(__dirname, 'theme.ts') }
      if (args.path === '@hcengineering/contact-resources') return virtual('contact')
      if (args.path === '@hcengineering/view') return virtual('view')
      if (args.path === '@hcengineering/platform') return virtual('platform')
      if (args.path === '@hcengineering/core') return virtual('core')
      if (args.path === '@hcengineering/analytics') return virtual('analytics')
      if (args.path === '@hcengineering/contact') return virtual('contactModel')
      if (args.path === '@hcengineering/communication-types') return virtual('communicationTypes')
      if (!args.path.startsWith('.')) return undefined

      const target = resolve(args.resolveDir, args.path)
      if (target === resolve(root, '../../packages/ui/src/resize')) {
        return { path: resolve(__dirname, 'resize.ts') }
      }
      if (target === resolve(source, 'actions')) return virtual('actions')
      if (target === resolve(source, 'stores')) return virtual('stores')
      if (target === resolve(source, 'plugin')) return virtual('plugin')
      if (target === resolve(source, 'components/message/MessageContentViewer.svelte')) {
        return { path: resolve(tests, 'MessageTestContent.svelte') }
      }
      if (
        target === resolve(source, 'components/message/MessageFooter.svelte') ||
        target === resolve(source, 'components/message/OneRowMessageBody.svelte') ||
        target === resolve(source, 'components/input/MessageInput.svelte')
      ) {
        return { path: emptyComponent }
      }
      if (args.path === '..' && target === resolve(root, '../../packages/ui/src')) return { path: ui }
      return undefined
    })
    build.onLoad({ filter: /.*/, namespace: 'message-actions-fixture' }, (args) => ({
      contents: virtualModules[args.path],
      loader: 'ts',
      resolveDir: root
    }))
  }
}

async function buildFixture (outfile) {
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: [resolve(__dirname, 'fixture.ts')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    sourcemap: 'inline',
    logLevel: 'warning',
    plugins: [
      fixtureAliases,
      sveltePlugin({
        preprocess: sveltePreprocess(),
        compilerOptions: { css: 'injected', generate: 'dom' }
      })
    ]
  })
}

module.exports = { buildFixture }

if (require.main === module) {
  const outfile = process.argv[2]
  if (outfile === undefined) throw new Error('Missing fixture output path')
  buildFixture(outfile).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
