<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { translateCB, type IntlString } from '@hcengineering/platform'
  import { languageStore } from '@hcengineering/ui'

  export let label: IntlString

  let value: string | undefined
  let translationRequest = 0

  $: {
    const request = ++translationRequest
    translateCB(label, {}, $languageStore, (translated) => {
      if (request === translationRequest) value = translated
    })
  }
</script>

<span class="label" title={value}>{value ?? label}</span>

<style>
  .label {
    display: block;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
