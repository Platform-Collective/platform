<!-- SPDX-License-Identifier: EPL-2.0 -->

<script lang="ts">
  export let label = ''
  export let message = ''
  export let person: { name: string } | undefined = undefined
  export let props: { person?: { name: string } } = {}
  export let value: string | number = ''
</script>

<span>{message || value || label || props.person?.name || person?.name || ''}</span>
