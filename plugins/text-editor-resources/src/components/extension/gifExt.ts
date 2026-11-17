//
// Copyright © 2026 Hardcore Engineering Inc.
// Copyright © 2026 Exaviz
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

import { type Blob, type Ref } from '@hcengineering/core'
import { getBlobRef, getFileUrl } from '@hcengineering/presentation'
import { GifNode, type GifOptions } from '@hcengineering/text'

export interface GifExtensionOptions extends GifOptions {
  getBlobRef: (fileId: Ref<Blob>, filename?: string, size?: number) => Promise<{ src: string, srcset: string }>
  // The workspace GIF settings. autoLoadExternal turns the click-to-load placeholder off.
  settings: Readable<{ autoLoadExternal: boolean }>
}

// Callbacks of external GIF node views that still show the click-to-load placeholder.
type PlaceholderSync = () => void

// A GIF is served unresized: the front deliberately skips preview generation for image/gif so
// the animation survives, so there is no point requesting a sized variant here.
export const GifExtension = GifNode.extend<GifExtensionOptions>({
  addOptions () {
    return {
      getBlobRef: async (file, name, size) => await getBlobRef(file, name, size),
      getFileUrl: (fileId) => getFileUrl(fileId)
    }
  },

  addNodeView () {
    return ({ editor, node }) => {
      const img = document.createElement('img')
      img.setAttribute('data-type', this.name)
      img.className = 'text-editor-gif'

      const alt = node.attrs.alt
      if (alt != null) img.alt = alt
      const width = node.attrs.width
      if (width != null) img.width = width
      const height = node.attrs.height
      if (height != null) img.height = height

      const fileId = node.attrs['file-id']
      if (fileId != null) {
        void this.options.getBlobRef(fileId).then(({ src, srcset }) => {
          img.src = src
          if (srcset !== '') img.srcset = srcset
        })
      } else if (node.attrs.src != null) {
        // An external source. The URL is used exactly as provided: some providers forbid
        // modifying their media URLs, including stripping query parameters.
        const src: string = node.attrs.src
        // The node view's own DOM node must stay stable for ProseMirror, so the placeholder and
        // the image are swapped inside a wrapper rather than replacing the node view element.
        const wrapper = document.createElement('span')
        wrapper.className = 'text-editor-gif-wrapper'
        let loaded = false
        // Collaborative editors are created read-only and turn editable once synced, and a
        // message being edited switches too, so follow editor events: when the editor is
        // editable (composer or editing) the GIF is shown directly, as before.
        const sync = (): void => {
          if (editor.isEditable) load()
        }
        let unsubscribe = (): void => {}
        const stopSettings = (): void => {
          unsubscribe()
          unsubscribe = () => {}
        }
        const load = (): void => {
          if (loaded) return
          loaded = true
          stopSettings()
          this.storage.placeholderSyncs.delete(sync)
          // No referrer: the workspace address is not sent along with the request to the external host.
          img.setAttribute('referrerpolicy', 'no-referrer')
          img.src = src
          wrapper.replaceChildren(img)
          // Nothing left to watch once the GIF is loaded.
          editor.off('transaction', sync)
          editor.off('update', sync)
        }
        // When a workspace admin turned on automatic loading, the GIF loads without a click. The
        // setting can arrive after the node view is built, so follow it until the GIF is loaded.
        if (editor.isEditable) {
          load()
        } else {
          wrapper.appendChild(createExternalGifPlaceholder(alt, load))
          editor.on('transaction', sync)
          editor.on('update', sync)
          this.storage.placeholderSyncs.add(sync)
          unsubscribe = this.options.settings.subscribe((settings) => {
            if (settings.autoLoadExternal) load()
          })
          // The subscription may have loaded the GIF before unsubscribe was assigned.
          if (loaded) stopSettings()
        }
        return {
          dom: wrapper,
          destroy: () => {
            stopSettings()
            this.storage.placeholderSyncs.delete(sync)
            editor.off('transaction', sync)
            editor.off('update', sync)
          }
        }
      }

      return { dom: img }
    }
  }
})
