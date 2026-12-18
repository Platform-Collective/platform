<script lang="ts">
  import platform, { OK, PlatformEvent, Severity, Status, addEventListener, getMetadata } from '@hcengineering/platform'
  import { onDestroy, onMount } from 'svelte'
  import type { AnyComponent, WidthType } from '../../types'
  import { deviceSizes, deviceWidths } from '../../types'
  // import { applicationShortcutKey } from '../../utils'
  import { Theme, themeStore } from '@hcengineering/theme'
  import {
    IconArrowLeft,
    IconArrowRight,
    checkMobile,
    deviceOptionsStore as deviceInfo,
    checkAdaptiveMatching,
    getLocalWeekStart
  } from '../../'
  import { desktopPlatform, getCurrentLocation, location, locationStorageKeyId, navigate } from '../../location'
  import uiPlugin from '../../plugin'
  import Component from '../Component.svelte'
  import Label from '../Label.svelte'
  import StatusComponent from '../Status.svelte'
  import Clock from './Clock.svelte'
  import RootBarExtension from './RootBarExtension.svelte'
  import RootBarExtensionTarget from './RootBarExtensionTarget.svelte'
  import Settings from './Settings.svelte'
  import { isAppFocusedStore } from '../../stores'
  import { loadFirstDayOfWeek, resolveFirstDayOfWeek } from '../../firstDayOfWeek'
  import { observeViewport, viewportStore } from '../../viewport'

  let application: AnyComponent | undefined

  function updateAppFocused(isFocused: boolean): void {
    const isFocusedCurrent = $isAppFocusedStore
    const isFocusedNew = isFocused && !document.hidden && document.hasFocus()
    if (isFocusedCurrent !== isFocusedNew) {
      isAppFocusedStore.set(isFocusedNew)
    }
  }
  function visibilityChangeHandler(): void {
    updateAppFocused(!document.hidden)
  }
  function handleWindowFocus(): void {
    updateAppFocused(true)
  }
  function handleWindowBlur(): void {
    updateAppFocused(false)
  }
  function handleWindowBeforeUnload(): void {
    // Many text inputs across the platform rely on the blur event to persist state,
    // but they don’t account for cases where the tab is forcefully closed, navigated away from, or destroyed.
    // Handling beforeunload for every input individually is impractical,
    // so leveraging existing blur behavior is a more maintainable approach.
    // While not foolproof—since most blur handlers are async and may not complete in time, it’s sufficient for most cases.
    // A more robust solution, such as tracking pending async mutations to block tab unload,
    // would require significant reworks across the board.
    ;(document.activeElement as HTMLElement)?.blur?.()
  }

  onMount(() => {
    document.addEventListener('visibilitychange', visibilityChangeHandler)
    window.addEventListener('wheel', handleWindowFocus)
    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('blur', handleWindowBlur)
    window.addEventListener('beforeunload', handleWindowBeforeUnload)
    const dispose = observeViewport(window)
    const style = document.documentElement.style
    const properties = [
      '--app-height',
      '--viewport-layout-width',
      '--viewport-layout-height',
      '--viewport-visible-height',
      '--viewport-offset-top',
      '--viewport-offset-left',
      '--viewport-scale'
    ]
    const previous = properties.map((name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)])
    const unsubscribe = viewportStore.subscribe((viewport) => {
      const values = [
        `${viewport.visibleHeight}px`,
        `${viewport.layoutWidth}px`,
        `${viewport.layoutHeight}px`,
        `${viewport.visibleHeight}px`,
        `${viewport.offsetTop}px`,
        `${viewport.offsetLeft}px`,
        `${viewport.scale}`
      ]
      properties.forEach((name, i) => style.setProperty(name, values[i]))
    })
    return () => {
      unsubscribe()
      dispose()
      previous.forEach(([name, value, priority]) => {
        if (value === '') style.removeProperty(name)
        else style.setProperty(name, value, priority)
      })
    }
  })

  onDestroy(() => {
    document.removeEventListener('visibilitychange', visibilityChangeHandler)
    window.removeEventListener('wheel', handleWindowFocus)
    window.removeEventListener('focus', handleWindowFocus)
    window.removeEventListener('blur', handleWindowBlur)
    window.removeEventListener('beforeunload', handleWindowBeforeUnload)
  })

  onDestroy(
    location.subscribe((loc) => {
      const routes = getMetadata(uiPlugin.metadata.Routes) ?? new Map()
      const component = loc.path[0]

      application = routes.get(component)
      if (application === undefined && Array.from(routes.values()).includes(component as AnyComponent)) {
        // if component id is used
        application = component as AnyComponent
      }

      if (application === undefined) {
        let last = loc.path[1] !== undefined ? localStorage.getItem(`${locationStorageKeyId}_${loc.path[1]}`) : null
        if (last === null) {
          last = localStorage.getItem(locationStorageKeyId)
        }
        let useDefault = true
        if (last !== null) {
          const storedLoc = JSON.parse(last)
          const key = storedLoc.path?.[0]
          if (Array.from(routes.values()).includes(key) || Array.from(routes.keys()).includes(key)) {
            useDefault = false
            navigate(storedLoc)
          }
        }
        if (useDefault) {
          application = getMetadata(uiPlugin.metadata.DefaultApplication)
          if (application !== undefined) {
            const loc = getCurrentLocation()
            loc.path = [application]
            navigate(loc)
          }
        }
      }
    })
  )

  let status = OK
  let readonlyAccount = false
  let systemAccount = false
  let maintenanceTime = -1
  let maintenanceMessage: string | undefined

  addEventListener(PlatformEvent, async (_event, _status: Status) => {
    if (_status.code === platform.status.MaintenanceWarning) {
      maintenanceTime = _status.params.time
      maintenanceMessage = _status.params.message
    } else {
      if (_status.code === platform.status.RegularAccount) {
        readonlyAccount = false
        _status = OK
      }
      if (readonlyAccount) return
      if (_status.code === platform.status.ReadOnlyAccount) {
        readonlyAccount = true
      }
      if (_status.code === platform.status.SystemAccount) {
        systemAccount = true
        return
      }
      status = _status
    }
  })

  $: docWidth = $viewportStore.layoutWidth || window.innerWidth
  $: docHeight = $viewportStore.layoutHeight || window.innerHeight

  const isMobile = checkMobile()
  let isPortrait: boolean
  $: isPortrait = docWidth <= docHeight

  $: $deviceInfo.docWidth = docWidth
  $: $deviceInfo.docHeight = docHeight
  $: $deviceInfo.isPortrait = isPortrait
  $: $deviceInfo.isMobile = isMobile
  $: $deviceInfo.minWidth = docWidth <= 480
  $: $deviceInfo.twoRows = docWidth <= 680
  $: $deviceInfo.language = $themeStore.language
  $: $deviceInfo.fontSize = $themeStore.fontSize

  const sizes: Record<WidthType, boolean> = { xs: false, sm: false, md: false, lg: false, xl: false, xxl: false }
  const getSize = (width: number): WidthType => {
    return deviceSizes[deviceWidths.findIndex((it) => it === -1 || width <= it)]
  }
  const updateDeviceSize = (width: number): void => {
    const size = getSize(width)
    deviceWidths.forEach((_, i) => (sizes[deviceSizes[i]] = false))
    deviceWidths.forEach((dw, i) => {
      sizes[deviceSizes[i]] =
        dw === -1 ? deviceWidths[deviceWidths.length - 2] < width : width > dw || size === deviceSizes[i]
    })
    $deviceInfo.size = size
    $deviceInfo.sizes = sizes
  }
  $: updateDeviceSize(docWidth)

  $: secondRow = checkAdaptiveMatching($deviceInfo.size, 'xs')
  $: appsMini =
    $deviceInfo.isMobile &&
    (($deviceInfo.isPortrait && $deviceInfo.docWidth <= 480) ||
      (!$deviceInfo.isPortrait && $deviceInfo.docHeight <= 480))

  $deviceInfo.firstDayOfWeek = resolveFirstDayOfWeek(loadFirstDayOfWeek(), getLocalWeekStart())
</script>

<svelte:window on:dragover|preventDefault on:drop|preventDefault />

<Theme>
  <RootBarExtension position="left" />
  <RootBarExtension position="right" />
  <div id="ui-root" class:mobile-theme={isMobile}>
    {#if !$viewportStore.compact || $location.path[0] !== 'workbench'}
      <div class="antiStatusBar">
        <div class="flex-row-center h-full content-color gap-3 px-4">
          {#if desktopPlatform}
            <div class="history-box flex-row-center gap-3">
              <button
                id="statusbar-back"
                class="antiButton ghost jf-center bs-none no-focus resetIconSize statusButton square"
                style:color="var(--theme-dark-color)"
                on:click={() => {
                  history.back()
                }}
              >
                <IconArrowLeft size="small" />
              </button>
              <button
                id="statusbar-forward"
                class="antiButton ghost jf-center bs-none no-focus resetIconSize statusButton square"
                style:color="var(--theme-dark-color)"
                on:click={() => {
                  history.forward()
                }}
              >
                <IconArrowRight size="small" />
              </button>
            </div>
          {/if}
          {#if !secondRow}
            <div
              class="flex-row-center left-items flex-gap-1"
              class:ml-14={appsMini}
              style:-webkit-app-region="no-drag"
            >
              <RootBarExtensionTarget position="left" />
            </div>
          {/if}
          <div
            class="flex-row-center justify-center status-info"
            style:margin-left={(isPortrait && docWidth <= 480) || (!isPortrait && docHeight <= 480) ? '1.5rem' : '0'}
          >
            {#if maintenanceTime > 0}
              <div class="flex-grow flex-center flex-row-center" class:maintenanceScheduled={maintenanceTime > 0}>
                {#if maintenanceMessage !== undefined && maintenanceMessage.trim() !== ''}
                  {maintenanceMessage}
                {:else}
                  <Label label={platform.status.MaintenanceWarning} />
                {/if}
                <Label label={platform.status.MaintenanceWarningTime} params={{ time: maintenanceTime }} />
              </div>
            {:else if status.severity !== Severity.OK}
              <StatusComponent {status} />
            {/if}
            {#if systemAccount}
              <div class="flex-row-center maintenanceScheduled">
                <Label label={platform.status.SystemAccount} />
              </div>
            {/if}
          </div>
          <div class="flex-row-reverse flex-gap-0-5" style:-webkit-app-region="no-drag">
            <Settings />
            <Clock />
            <div class="flex-row-center flex-gap-0-5">
              {#if !secondRow}
                <RootBarExtensionTarget position="right" />
              {/if}
            </div>
          </div>
        </div>
        {#if secondRow}
          <div class="flex-between h-full content-color gap-3 px-2 second-row" style:-webkit-app-region="no-drag">
            <div class="flex-row-center flex-gap-0-5">
              <RootBarExtensionTarget position="left" />
            </div>
            <div class="flex-row-center flex-gap-0-5">
              <RootBarExtensionTarget position="right" />
            </div>
          </div>
        {/if}
      </div>
    {:else if maintenanceTime > 0 || status.severity !== Severity.OK || systemAccount}
      <div class="compact-status" role="status">
        {#if maintenanceTime > 0}
          <div>
            {#if maintenanceMessage !== undefined && maintenanceMessage.trim() !== ''}
              {maintenanceMessage}
            {:else}
              <Label label={platform.status.MaintenanceWarning} />
            {/if}
            <Label label={platform.status.MaintenanceWarningTime} params={{ time: maintenanceTime }} />
          </div>
        {/if}
        {#if status.severity !== Severity.OK}<StatusComponent {status} />{/if}
        {#if systemAccount}<Label label={platform.status.SystemAccount} />{/if}
      </div>
    {/if}
    <div class="app">
      {#if application}
        <Component is={application} appLoading={true} props={{}} />
      {:else}
        <div class="error">
          Application not found: {application}
        </div>
      {/if}
    </div>
  </div>
</Theme>

<style lang="scss">
  .compact-status {
    flex-shrink: 0;
    padding: 8px 16px;
    overflow-wrap: anywhere;
    color: var(--theme-content-color);
    background: var(--theme-button-pressed);
  }
  #ui-root {
    position: relative;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    // Protect every route when viewport-fit=cover exposes the unsafe edges.
    // Fixed AdaptiveForm frames own their padding independently of this box.
    padding-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
    padding-right: var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
    padding-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
    padding-left: var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
    height: calc(var(--app-height, 100vh) - var(--huly-top-indent, 0rem));
    height: calc(var(--viewport-visible-height, 100dvh) - var(--huly-top-indent, 0rem));

    .antiStatusBar {
      -webkit-app-region: drag;
      min-width: 0;
      min-height: var(--status-bar-height);
      height: var(--status-bar-height);
      // min-width: 600px;
      font-size: 0.75rem;
      line-height: 150%;
      background-color: var(--theme-statusbar-color);
      z-index: 1;

      .history-box {
        -webkit-app-region: no-drag;
        margin-left: var(--huly-history-box-left-indent, 4.625rem);
      }
      .maintenanceScheduled {
        padding: 0 0.5rem;
        width: fit-content;
        height: 1.25rem;
        max-width: 22rem;
        color: var(--tooltip-bg-color);
        background-color: var(--highlight-red);
        border-radius: 0.625rem;
      }

      .status-info {
        flex-grow: 1;
        text-align: center;
      }
      .logo-status {
        font-weight: 500;
        font-size: 14px;
        color: var(--theme-content-color);
      }

      .second-row {
        display: none;
      }

      @media print {
        display: none;
      }
    }

    &:has(.compact-shell) .app {
      height: 100%;
      min-height: 0;
    }

    .app {
      display: flex;
      height: calc(100% - var(--status-bar-height));

      .error {
        margin-top: 45vh;
        text-align: center;
      }

      @media print {
        flex-direction: column;
      }
    }
  }

  .left-items {
    overflow-x: auto;
  }

  @media (max-width: 480px) {
    #ui-root:has(.workbench-container) .antiStatusBar {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 2px 0;
      width: 100%;

      .second-row {
        display: flex;
      }
    }
  }
</style>
