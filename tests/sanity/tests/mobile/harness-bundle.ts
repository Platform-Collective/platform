// SPDX-License-Identifier: EPL-2.0
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

/** Bundle the isolated UI harness without an application server. */
export async function buildHarnessBundle (): Promise<string> {
  if (process.env.MOBILE_PWA_HARNESS_BUNDLE !== undefined) {
    return await readFile(process.env.MOBILE_PWA_HARNESS_BUNDLE, 'utf8')
  }
  return (
    await build({
      entryPoints: [path.join(__dirname, 'harness.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      mainFields: ['svelte', 'browser', 'module', 'main'],
      plugins: [
        {
          name: 'svelte',
          setup (builder) {
            // This import declares Svelte modules for TypeScript and has no runtime code.
            builder.onResolve({ filter: /^@hcengineering\/platform-rig\/profiles\/ui\/svelte$/ }, () => ({
              path: 'svelte-declarations',
              namespace: 'declarations'
            }))
            builder.onLoad({ filter: /.*/, namespace: 'declarations' }, () => ({ contents: '' }))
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
