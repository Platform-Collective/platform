<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { unknownError, type Status } from '@hcengineering/platform'
  import { createEventDispatcher } from 'svelte'

  export let okAction: () => Promise<void>
  export let canSave = false

  const dispatch = createEventDispatcher<{ close: undefined }>()
  let error: Status | undefined

  async function save(): Promise<void> {
    error = undefined
    try {
      await okAction()
      dispatch('close')
    } catch (err) {
      error = unknownError(err)
    }
  }
</script>

<button data-save disabled={!canSave} on:click={save} />
{#if error !== undefined}
  <div role="alert">{error.code}</div>
{/if}
<slot />
