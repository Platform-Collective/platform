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
import presentation, { getBlobRef, getFileUrl, gifSettings } from '@hcengineering/presentation'
import { translate } from '@hcengineering/platform'
import { GifNode, type GifOptions } from '@hcengineering/text'
import { Plugin } from '@tiptap/pm/state'
import { type Readable } from 'svelte/store'

// Placeholder for an external GIF in a read-only editor view. The external URL is only assigned
// to the image after the reader clicks (or presses Enter/Space), so the browser does not contact
// the external host (GIPHY) before that. The placeholder shows "GIF", the alt/title and "Load GIF".
function createExternalGifPlaceholder (alt: unknown, onLoad: () => void): HTMLElement {
  const placeholder = document.createElement('span')
  placeholder.className = 'text-editor-gif-placeholder'
  placeholder.setAttribute('role', 'button')
  placeholder.setAttribute('tabindex', '0')
  if (typeof alt === 'string' && alt !== '') placeholder.title = alt

  const provider = document.createElement('span')
  provider.className = 'text-editor-gif-placeholder-provider'
  const title = document.createElement('span')
  title.className = 'text-editor-gif-placeholder-title'
  if (typeof alt === 'string') title.textContent = alt
  const loadLabel = document.createElement('span')
  loadLabel.className = 'text-editor-gif-placeholder-load'
  placeholder.append(provider, title, loadLabel)
  void translate(presentation.string.ExternalGif, {}).then((text) => {
    provider.textContent = text
  })
  void translate(presentation.string.LoadGif, {}).then((text) => {
    loadLabel.textContent = text
  })

  placeholder.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onLoad()
  })
  placeholder.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onLoad()
    }
  })
  return placeholder
}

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
      getFileUrl: (fileId) => getFileUrl(fileId),
      settings: gifSettings
    }
  },

  addAttributes () {
    const parent: Record<string, Record<string, unknown>> = this.parent?.() ?? {}
    const src = parent.src ?? {}
    return {
      ...parent,
      // Only in the editor: serialize the external URL as data-gif-src, not src. TipTap builds the
      // editor view from the schema before it registers node views, so an <img src> here would make
      // the browser request the external (GIPHY) file even when the node view then shows a
      // click-to-load placeholder. The shared node keeps src for HTML export (email, bridges), and
      // parsing accepts both forms.
      src: {
        ...src,
        renderHTML: (attributes) => {
          if (attributes.src == null) return {}
          return { 'data-gif-src': attributes.src }
        },
        parseHTML: (element) => element.getAttribute('data-gif-src') ?? element.getAttribute('src')
      }
    }
  },

  addProseMirrorPlugins () {
    const syncs = this.storage.placeholderSyncs
    // editor.setEditable(editable, false), used when the content is invalid, updates the view
    // without emitting 'update' or 'transaction'. ProseMirror still calls plugin view updates,
    // so an editable editor does not keep showing the placeholder.
    return [
      new Plugin({
        view: () => ({
          update: () => {
            for (const sync of [...syncs]) sync()
          }
        })
      })
    ]
  },

  addStorage () {
    return {
      placeholderSyncs: new Set<PlaceholderSync>()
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
