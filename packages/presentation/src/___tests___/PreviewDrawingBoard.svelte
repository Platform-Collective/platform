<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import DrawingBoard from '../components/DrawingBoard.svelte'
  import type { DrawingData } from '../drawing'

  export let props: {
    drawings: DrawingData[]
    drawingEditable?: boolean
    createDrawing: (data: DrawingData) => Promise<void>
  }
</script>

<DrawingBoard
  active
  readonly={props.drawingEditable !== true}
  imageWidth={100}
  imageHeight={100}
  drawings={props.drawings}
  createDrawing={props.createDrawing}
/>
