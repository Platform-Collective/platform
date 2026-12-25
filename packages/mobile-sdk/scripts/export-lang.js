//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

// Collects the translation files of all plugins into one file per language:
//   lang/<language>.json = { "<plugin id>": <content of the plugin's lang/<language>.json> }
//   lang/plugins.json    = sorted list of plugin ids
//
// Runs as the first step of the build. The files are build output and are not committed.
// Every package it reads translations from must be a dependency in package.json, so Rush
// rebuilds this package when one of them changes. The script fails if one is missing.
//
// Usage:
//   node scripts/export-lang.js          write the files
//   node scripts/export-lang.js --check  fail if the files are out of date

const fs = require('fs')
const path = require('path')

// The languages of the web client (packages/ui/lang).
const LANGUAGES = ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt', 'pt-br', 'ru', 'tr', 'zh']
const root = path.resolve(__dirname, '../../..')
const outDir = path.resolve(__dirname, '../lang')

// Translation folders outside `plugins/<name>-assets`.
const EXTRA_SOURCES = [
  { id: 'core', dir: 'foundations/core/packages/core/lang' },
  { id: 'platform', dir: 'foundations/core/packages/platform/lang' },
  { id: 'presentation', dir: 'packages/presentation/lang' },
  { id: 'ui', dir: 'packages/ui/lang' }
]

function checkDeclared (sources) {
  const own = require('../package.json')
  const declared = new Set([...Object.keys(own.dependencies ?? {}), ...Object.keys(own.devDependencies ?? {})])
  const missing = []
  for (const source of sources) {
    const name = require(path.join(root, source.dir, '..', 'package.json')).name
    if (!declared.has(name)) missing.push(name)
  }
  if (missing.length > 0) {
    throw new Error(
      `Add to devDependencies of packages/mobile-sdk/package.json (as "workspace:^<version>") and run "rush update", ` +
        `so the build is redone when their translations change: ${missing.join(', ')}`
    )
  }
}

function listSourceFiles (dir) {
  const result = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...listSourceFiles(full))
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) result.push(full)
  }
  return result
}

// The plugin id is declared in the plugin package as: export const xxxId = 'xxx' as Plugin
function findPluginId (pluginName) {
  const srcDir = path.join(root, 'plugins', pluginName, 'src')
  if (!fs.existsSync(srcDir)) {
    throw new Error(`No plugin package for plugins/${pluginName}-assets`)
  }
  const ids = new Set()
  for (const file of listSourceFiles(srcDir)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(/export const \w+Id\s*=\s*'([^']+)'\s+as\s+Plugin\b/g)) {
      ids.add(match[1])
    }
  }
  if (ids.size !== 1) {
    throw new Error(`Expected one plugin id in plugins/${pluginName}/src, found: ${[...ids].join(', ') || 'none'}`)
  }
  return [...ids][0]
}

function findSources () {
  const sources = [...EXTRA_SOURCES]
  const pluginsDir = path.join(root, 'plugins')
  for (const name of fs.readdirSync(pluginsDir).sort()) {
    if (!name.endsWith('-assets')) continue
    const dir = path.join('plugins', name, 'lang')
    if (!fs.existsSync(path.join(root, dir, 'en.json'))) continue
    sources.push({ id: findPluginId(name.slice(0, -'-assets'.length)), dir })
  }
  const seen = new Map()
  for (const source of sources) {
    if (seen.has(source.id)) {
      throw new Error(`Plugin id "${source.id}" is used by both ${seen.get(source.id)} and ${source.dir}`)
    }
    seen.set(source.id, source.dir)
  }
  // Plain code unit order: the same on every machine, unlike localeCompare.
  return sources.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

function sortKeys (value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const result = {}
  for (const key of Object.keys(value).sort()) result[key] = sortKeys(value[key])
  return result
}

/** Returns { fileName: content } for all generated files. */
function collect () {
  const sources = findSources()
  checkDeclared(sources)
  const files = {}
  for (const language of LANGUAGES) {
    const bundle = {}
    for (const source of sources) {
      const file = path.join(root, source.dir, `${language}.json`)
      // A plugin without this language falls back to English at run time.
      if (!fs.existsSync(file)) continue
      bundle[source.id] = sortKeys(JSON.parse(fs.readFileSync(file, 'utf8')))
    }
    files[`${language}.json`] = JSON.stringify(bundle, null, 2) + '\n'
  }
  files['plugins.json'] = JSON.stringify(sources.map((it) => it.id), null, 2) + '\n'
  return files
}

function main () {
  const check = process.argv.includes('--check')
  const files = collect()
  const stale = []
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(outDir, name)
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
    if (current === content) continue
    if (check) stale.push(name)
    else {
      fs.mkdirSync(outDir, { recursive: true })
      fs.writeFileSync(file, content)
      console.log(`written lang/${name}`)
    }
  }
  if (stale.length > 0) {
    console.error(`Out of date: ${stale.map((it) => `lang/${it}`).join(', ')}. Run "rushx build" in packages/mobile-sdk.`)
    process.exit(1)
  }
}

module.exports = { collect, LANGUAGES }

if (require.main === module) main()
