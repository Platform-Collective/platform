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

import { type Plugin, addStringsLoader } from '@hcengineering/platform'

/**
 * Translations of all plugins for one language, as stored in `lang/<language>.json`
 * of this package: plugin id to the content of the plugin's translation file.
 * @public
 */
export type StringsBundle = Record<string, Record<string, string | Record<string, string>>>

/**
 * Registers the translation bundles of this package in the platform, so `translate` from
 * `@hcengineering/platform` gives the same texts as the web client.
 *
 * @param plugins - plugin ids, the content of `lang/plugins.json`
 * @param load - loads `lang/<language>.json`; called once per language
 * @public
 */
export function addStringsBundle (plugins: string[], load: (language: string) => Promise<StringsBundle>): void {
  const bundles = new Map<string, Promise<StringsBundle>>()
  const loadOnce = async (language: string): Promise<StringsBundle> => {
    let bundle = bundles.get(language)
    if (bundle === undefined) {
      bundle = load(language)
      bundles.set(language, bundle)
      // Do not keep a failed load: the next call tries again.
      bundle.catch(() => {
        bundles.delete(language)
      })
    }
    return await bundle
  }
  for (const plugin of plugins) {
    addStringsLoader(plugin as Plugin, async (language) => (await loadOnce(language))[plugin] ?? {})
  }
}
