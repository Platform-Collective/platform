<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string
  export let value: string[] = []
  export let onChange: (members: string[]) => void

  function updateMembers(event: Event & { currentTarget: HTMLInputElement }): void {
    const selection = event.currentTarget.value
    onChange(selection === '' ? [] : selection.split(','))
  }
</script>

<input aria-label={label} value={value.join(',')} on:input={updateMembers} />
