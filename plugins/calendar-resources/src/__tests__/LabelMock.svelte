<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import * as messages from '../../../calendar-assets/lang/en.json'

  export let label: string
  export let params: Record<string, string> = {}

  $: text = Object.entries(params).reduce(
    (value, [key, param]) => value.replace(`{${key}}`, param),
    (messages.string as Record<string, string>)[label] ?? label
  )
</script>

<span>{text}</span>
