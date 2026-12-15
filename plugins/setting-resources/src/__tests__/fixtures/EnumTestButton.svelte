<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string = ''
  export let disabled: boolean = false
  export let hasMenu: boolean = false
  export let pressed: boolean = false
</script>

<button
  type="button"
  aria-label={label || (hasMenu ? 'Options' : undefined)}
  aria-pressed={pressed}
  {disabled}
  on:click
>
  {label}
</button>
