<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string
  export let params: Record<string, string> = {}

  $: text = Object.entries(params).reduce(
    (value, [key, param]) => value.replace(`{${key}}`, param),
    label
  )
</script>

<span>{text}</span>
