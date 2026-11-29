// SPDX-License-Identifier: EPL-2.0
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

/** Render the real Root and Workbench styles with isolated route/service dependencies. */
export async function buildRootHarnessBundle (): Promise<string> {
  const root = path.resolve(__dirname, '../../../..')
  const workbench = await readFile(
    path.join(root, 'plugins/workbench-resources/src/components/Workbench.svelte'),
    'utf8'
  )
  const workbenchStyle = workbench.match(/<style lang="scss">([\s\S]*?)<\/style>/)?.[1]
  if (workbenchStyle === undefined) throw new Error('Missing Workbench styles')
  const modules: Record<string, string> = {
    platform:
      "export const OK={severity:0}; export const Severity={OK:0}; export const PlatformEvent='event'; export const addEventListener=()=>{}; export const getMetadata=k=>k==='routes'?new Map([['test','app']]):undefined; export default {status:{}};",
    theme:
      "import {writable} from 'svelte/store'; import Theme from 'fixture-slot'; export {Theme}; export const themeStore=writable({language:'en',fontSize:16});",
    ui: "import {writable} from 'svelte/store'; import Empty from 'fixture-empty'; export {Empty as IconArrowLeft,Empty as IconArrowRight}; export const checkMobile=()=>false; export const getLocalWeekStart=()=>0; export const checkAdaptiveMatching=(size,target)=>size===target; export const deviceOptionsStore=writable({navigator:{visible:true},sizes:{}});",
    location:
      "import {readable} from 'svelte/store'; export const desktopPlatform=false; export const location=readable({path:['test']}); export const locationStorageKeyId='location'; export const getCurrentLocation=()=>({path:['test']}); export const navigate=()=>true;",
    plugin: "export default {metadata:{Routes:'routes',DefaultApplication:'default'}};",
    stores: "import {writable} from 'svelte/store'; export const isAppFocusedStore=writable(false);"
  }
  const route = `
    <script>
      import AdaptiveForm from '@hcengineering/ui/src/components/AdaptiveForm.svelte';
      import { viewportStore } from '@hcengineering/ui/src/viewport';
      import { getEmbeddedLabel } from '@hcengineering/platform';
      import { ThemeOptions, themeStore } from '@hcengineering/theme';
      themeStore.set(new ThemeOptions(16, false, 'en', 'emoji-system'));
      let opened = false;
      let draft = '';
    </script>
    <div class="workbench-container">
      <div class="antiPanel-application">
        <div class="hamburger-container">
          <button class="logo-container mini">Workspace</button>
          <button class="topmenu-container mini">Menu</button>
        </div>
      </div>
      <main aria-label="Existing view" hidden={opened}>
        <label>Legacy draft<textarea bind:value={draft} /></label>
        <button on:click={() => { opened = true }}>Open form</button>
      </main>
      {#if opened}
        <AdaptiveForm compact={$viewportStore.compact} label={getEmbeddedLabel('Nested form')}>
          <h1 slot="header">Nested form</h1>
          <label>Form draft<textarea bind:value={draft} /></label>
          <button slot="footer" on:click={() => { opened = false }}>Close form</button>
        </AdaptiveForm>
      {/if}
    </div>
    <style lang="scss">
      ${workbenchStyle}
      :global(body) { margin: 0; --status-bar-height: 36px; }
      :global(*) { box-sizing: border-box; }
    </style>`
  return (
    await build({
      stdin: {
        contents: `import Root from '@hcengineering/ui/src/components/internal/Root.svelte'; new Root({target:document.body});`,
        resolveDir: __dirname
      },
      bundle: true,
      write: false,
      format: 'iife',
      mainFields: ['svelte', 'browser', 'module', 'main'],
      plugins: [
        {
          name: 'root-fixture',
          setup (builder) {
            builder.onResolve({ filter: /^fixture-/ }, ({ path }) => ({ path, namespace: 'fixture' }))
            builder.onResolve({ filter: /.*/ }, (args) => {
              if (!args.importer.endsWith('/internal/Root.svelte')) return
              const names: Record<string, string> = {
                '@hcengineering/platform': 'platform',
                '@hcengineering/theme': 'theme',
                '../../': 'ui',
                '../../location': 'location',
                '../../plugin': 'plugin',
                '../../stores': 'stores'
              }
              if (names[args.path] !== undefined) return { path: names[args.path], namespace: 'fixture' }
              if (args.path.endsWith('.svelte')) {
                return {
                  path: args.path.endsWith('/Component.svelte') ? 'fixture-route' : 'fixture-empty',
                  namespace: 'fixture'
                }
              }
            })
            builder.onResolve({ filter: /^@hcengineering\/platform-rig\/profiles\/ui\/svelte$/ }, () => ({
              path: 'declarations',
              namespace: 'fixture'
            }))
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, async ({ path: name }) => {
              if (name === 'declarations') return { contents: '' }
              if (modules[name] !== undefined) return { contents: modules[name], resolveDir: __dirname }
              const source = name === 'fixture-route' ? route : name === 'fixture-slot' ? '<slot />' : ''
              const filename = path.join(__dirname, `${name}.svelte`)
              const transformed = await preprocess(source, sveltePreprocess(), { filename })
              return {
                contents: compile(transformed.code, { filename, css: 'injected' }).js.code,
                resolveDir: __dirname
              }
            })
            builder.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
              const source = await preprocess(await readFile(filename, 'utf8'), sveltePreprocess(), { filename })
              return {
                contents: compile(source.code, { filename, css: 'injected' }).js.code,
                resolveDir: path.dirname(filename)
              }
            })
          }
        }
      ]
    })
  ).outputFiles[0].text
}
