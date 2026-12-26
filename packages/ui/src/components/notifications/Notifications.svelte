<script lang="ts">
  import Notification from './Notification.svelte'
  import { NotificationPosition } from './NotificationPosition'
  import store from './store'

  const positionByClassName = {
    'bottom-left': NotificationPosition.BottomLeft,
    'bottom-right': NotificationPosition.BottomRight,
    'top-left': NotificationPosition.TopLeft,
    'top-right': NotificationPosition.TopRight
  }

  const maxVisibleNotifications = 3
</script>

<slot />
<div class="notifications no-print">
  {#each Object.entries(positionByClassName) as [className, position]}
    <div class={className} style:z-index={9999}>
      {#each $store.slice(0, maxVisibleNotifications) as notification (notification.id)}
        {#if notification.position === position}
          <Notification {notification} />
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style lang="scss">
  .top-left {
    position: fixed;
    top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
    left: var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
  }

  .top-right {
    position: fixed;
    top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
    right: var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
  }

  .bottom-left {
    position: fixed;
    bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
    left: var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
  }

  .bottom-right {
    position: fixed;
    bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
    right: var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
  }
</style>
