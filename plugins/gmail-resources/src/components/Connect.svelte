<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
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
  import { Analytics } from '@hcengineering/analytics'
  import { getMetadata, translate } from '@hcengineering/platform'
  import { Button, desktopPlatform, Html, IconClose, IconError, Label, themeStore } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import gmail from '../plugin'
  import { concatLink } from '@hcengineering/core'
  import presentation from '@hcengineering/presentation'
  import { getGmailAuthUrl } from '../connect'

  const dispatch = createEventDispatcher<{ close: void }>()

  function close(): void {
    dispatch('close')
  }

  let connecting = false
  const gmailUrl = getMetadata(gmail.metadata.GmailURL) ?? ''
  let error = false
  let browserOpened = false

  async function sendRequest(): Promise<void> {
    try {
      connecting = true
      error = false
      browserOpened = false
      const link = concatLink(gmailUrl, '/signin')
      const url = new URL(link)
      url.search = new URLSearchParams({
        redirectURL: (getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin) + window.location.pathname
      }).toString()

      const redirectTo = await getGmailAuthUrl(url.toString(), getMetadata(presentation.metadata.Token))
      const authWindow = window.open(redirectTo)
      if (desktopPlatform) {
        browserOpened = true
      } else if (authWindow === null) {
        error = true
      } else {
        close()
      }
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      error = true
    } finally {
      connecting = false
    }
  }

  let label = ''

  async function updateLabel(language: string): Promise<void> {
    label = await translate(gmail.string.GooglePrivacy, {}, language)
  }

  $: updateLabel($themeStore.language).catch(Analytics.handleError)
</script>

<div class="card">
  <div class="flex-between header">
    <div class="overflow-label fs-title"><Label label={gmail.string.ConnectGmail} /></div>
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="tool" on:click={close}>
      <IconClose size="small" />
    </div>
  </div>
  <div class="content">
    {#if desktopPlatform}
      <div><Label label={gmail.string.ContinueInBrowser} /></div>
    {/if}
    <Label label={gmail.string.RedirectGoogle} />
    <div class="mt-2">
      <Html value={label} />
    </div>

    {#if error}
      <div class="flex-row-center gap-2 pt-2" role="alert">
        <IconError size="medium" />
        <Label label={gmail.string.ConnectFailed} />
      </div>
    {:else if browserOpened}
      <div class="mt-2" role="status"><Label label={gmail.string.FinishInBrowser} /></div>
    {/if}

    <div class="footer">
      <Button label={gmail.string.Connect} kind="primary" disabled={connecting} on:click={sendRequest} />
    </div>
  </div>
</div>

<style lang="scss">
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 20rem;
    min-width: 20rem;
    max-width: 20rem;
    background-color: var(--popup-bg-hover);
    border-radius: 0.75rem;
    box-shadow: var(--popup-shadow);

    .header {
      flex-shrink: 0;
      margin: 1.75rem 1.75rem 1.25rem;

      .tool {
        cursor: pointer;
        &:hover {
          color: var(--caption-color);
        }
        &:active {
          color: var(--accent-color);
        }
      }
    }

    .content {
      flex-shrink: 0;
      flex-grow: 1;
      height: fit-content;
      margin: 0 1.75rem 0.5rem;
    }

    .footer {
      display: flex;
      flex-direction: row-reverse;
      justify-content: space-between;
      align-items: center;
      padding: 1rem 0;
    }
  }
</style>
