<!--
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
-->
<script lang="ts">
  import { getCurrentAccount, isOwnerOrMaintainer } from '@hcengineering/core'
  import { Button, Label, Scroller, Toggle, showPopup } from '@hcengineering/ui'
  import { MessageBox, createQuery, getClient, gifSettings } from '@hcengineering/presentation'
  import { setPlatformStatus, unknownError } from '@hcengineering/platform'
  import gifPlugin, { type WorkspaceGif, canRemoveGif } from '@hcengineering/gif'
  import { saveGifSetting } from '../../saveGifSetting'
  import GifCell from '../GifCell.svelte'
  import GifUploadPopup from '../GifUploadPopup.svelte'

  const client = getClient()
  let gifs: WorkspaceGif[] = []

  const query = createQuery()
  $: query.query(gifPlugin.class.WorkspaceGif, {}, (res) => {
    gifs = res
  })

  // A shared library with no way to remove anything is one tasteless upload from a problem, so the
  // row goes. THE BLOB DOES NOT. Every message that already contains this gif stores the blob id,
  // not a copy, and nothing rewrites sent messages - so deleting the blob here breaks every one of
  // them permanently, for everyone, with no recovery. Removing the row only takes it out of the
  // picker, which is what "remove from the library" has to mean.
  // The cost is an orphan blob per removal. That is deliberate: an accumulating datalake is a
  // housekeeping problem, a broken message history is not recoverable. A sweep that deletes blobs
  // no live message references is the correct fix and belongs server-side, not behind this button.
  // Who may remove: the member who uploaded the entry, or a workspace admin (owner or
  // maintainer). Removal takes the gif out of every member's picker, so it asks first. The server
  // enforces the same rule, for edits too (GifMiddleware in server-gif); here it only disables the
  // button.
  const me = getCurrentAccount()
  const isAdmin = isOwnerOrMaintainer()

  // The two workspace settings. Only a workspace admin can change them (GifMiddleware refuses
  // anyone else), so the switches are disabled for everyone else.
  async function changeSetting(patch: { enabled?: boolean, autoLoadExternal?: boolean }): Promise<void> {
    try {
      await saveGifSetting(client, patch)
    } catch (err: any) {
      await setPlatformStatus(unknownError(err))
    }
  }

  function confirmRemove(gif: WorkspaceGif): void {
    showPopup(MessageBox, {
      label: gifPlugin.string.ConfirmRemoveGif,
      message: gifPlugin.string.RemoveGifDescription,
      dangerous: true,
      action: async () => {
        // MessageBox has no error path: a rejected action leaves the dialog spinning. The server
        // refuses a removal of an entry it no longer holds (GifMiddleware), which happens when it
        // was already removed, e.g. from another tab. Then there is nothing left to do. Any other
        // failure is reported.
        try {
          await client.removeDoc(gif._class, gif.space, gif._id)
        } catch (err: any) {
          const gone = await client.findOne(gif._class, { _id: gif._id }).then(
            (doc) => doc === undefined,
            () => false
          )
          if (!gone) await setPlatformStatus(unknownError(err))
        }
      }
    })
  }
</script>

<div class="gifSettings">
  <div class="gifSettings-options">
    <div class="gifSettings-option">
      <div class="text">
        <span class="name"><Label label={gifPlugin.string.GifEnabled} /></span>
        <span class="detail"><Label label={gifPlugin.string.GifEnabledHint} /></span>
      </div>
      <Toggle
        id="gif-enabled"
        on={$gifSettings.enabled}
        disabled={!isAdmin}
        on:change={(evt) => {
          void changeSetting({ enabled: evt.detail })
        }}
      />
    </div>
    <div class="gifSettings-option">
      <div class="text">
        <span class="name"><Label label={gifPlugin.string.AutoLoadGiphy} /></span>
        <span class="detail"><Label label={gifPlugin.string.AutoLoadGiphyHint} /></span>
      </div>
      <Toggle
        id="gif-auto-load-giphy"
        on={$gifSettings.autoLoadExternal}
        disabled={!isAdmin}
        on:change={(evt) => {
          void changeSetting({ autoLoadExternal: evt.detail })
        }}
      />
    </div>
  </div>
  <div class="gifSettings-header">
    <span class="title"><Label label={gifPlugin.string.GifLibrary} /></span>
    <Button
      kind={'primary'}
      size={'small'}
      label={gifPlugin.string.UploadGif}
      on:click={() => {
        showPopup(GifUploadPopup, {}, undefined, () => {})
      }}
    />
  </div>

  {#if gifs.length === 0}
    <div class="gifSettings-empty">
      <span><Label label={gifPlugin.string.NoGifsYet} /></span>
      <span class="hint"><Label label={gifPlugin.string.NoGifsYetHint} /></span>
    </div>
  {:else}
    <Scroller>
      <div class="gifSettings-list">
        {#each gifs as gif (gif._id)}
          <div class="gifSettings-row">
            <div class="preview"><GifCell {gif} /></div>
            <div class="meta">
              <span class="name">{gif.title}</span>
              <span class="detail">{gif.width}x{gif.height} · {Math.round(gif.size / 1024)} KB</span>
            </div>
            <Button
              kind={'ghost'}
              size={'small'}
              label={gifPlugin.string.Remove}
              disabled={!canRemoveGif(gif, me.socialIds, isAdmin)}
              showTooltip={canRemoveGif(gif, me.socialIds, isAdmin)
                ? undefined
                : { label: gifPlugin.string.RemoveNotAllowed }}
              on:click={() => {
                confirmRemove(gif)
              }}
            />
          </div>
        {/each}
      </div>
    </Scroller>
  {/if}
</div>

<style lang="scss">
  .gifSettings {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    padding: 1rem;
  }

  .gifSettings-options {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-bottom: 1rem;
  }

  .gifSettings-option {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem;
    border-radius: var(--small-BorderRadius);
    background: var(--theme-bg-color);

    .text {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
    }
    .name {
      font-weight: 500;
      color: var(--theme-caption-color);
    }
    .detail {
      font-size: 0.75rem;
      color: var(--theme-dark-color);
    }
  }

  .gifSettings-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 0.75rem;

    .title {
      font-weight: 500;
      color: var(--theme-caption-color);
    }
  }

  .gifSettings-empty {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 2rem;
    text-align: center;
    color: var(--theme-dark-color);

    .hint {
      font-size: 0.8125rem;
    }
  }

  .gifSettings-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .gifSettings-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem;
    border-radius: var(--small-BorderRadius);
    background: var(--theme-bg-color);

    .preview {
      width: 3rem;
      height: 3rem;
      flex-shrink: 0;
      border-radius: var(--small-BorderRadius);
      overflow: hidden;
      background: var(--theme-button-default);
    }
    .meta {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
    }
    .name {
      font-weight: 500;
      color: var(--theme-caption-color);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .detail {
      font-size: 0.75rem;
      color: var(--theme-dark-color);
    }
  }
</style>
