<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { translateCB } from '@hcengineering/platform'
  import type { IntlString } from '@hcengineering/platform'

  export let label: IntlString
  let text = ''
  $: translateCB(label, {}, 'de', (translated) => {
    text = translated
  })
</script>

<span>{text}</span>
