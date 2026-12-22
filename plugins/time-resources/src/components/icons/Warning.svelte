<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { IconSize } from '@hcengineering/ui'

  export let size: IconSize = 'small'
  export let fill: string = 'currentColor'
</script>

<svg class="svg-{size}" {fill} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">
  <path
    fill-rule="evenodd"
    clip-rule="evenodd"
    d="M8 1.5C4.41 1.5 1.5 4.41 1.5 8C1.5 11.59 4.41 14.5 8 14.5C11.59 14.5 14.5 11.59 14.5 8C14.5 4.41 11.59 1.5 8 1.5ZM0.5 8C0.5 3.86 3.86 0.5 8 0.5C12.14 0.5 15.5 3.86 15.5 8C15.5 12.14 12.14 15.5 8 15.5C3.86 15.5 0.5 12.14 0.5 8Z"
  />
  <path
    fill-rule="evenodd"
    clip-rule="evenodd"
    d="M8 3.75C8.41 3.75 8.75 4.09 8.75 4.5V8.5C8.75 8.91 8.41 9.25 8 9.25C7.59 9.25 7.25 8.91 7.25 8.5V4.5C7.25 4.09 7.59 3.75 8 3.75Z"
  />
  <path
    fill-rule="evenodd"
    clip-rule="evenodd"
    d="M8 10.5C8.69 10.5 9.25 11.06 9.25 11.75C9.25 12.44 8.69 13 8 13C7.31 13 6.75 12.44 6.75 11.75C6.75 11.06 7.31 10.5 8 10.5Z"
  />
</svg>
