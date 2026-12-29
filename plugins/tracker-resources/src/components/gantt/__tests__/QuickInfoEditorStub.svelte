<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let isEditable: boolean | undefined = undefined
  export let editable: boolean | undefined = undefined
  export let readonly: boolean | undefined = undefined
</script>

<button type="button" disabled={isEditable === false || editable === false || readonly === true} />
