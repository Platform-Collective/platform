// SPDX-License-Identifier: EPL-2.0

import type * as Ui from '@hcengineering/ui'
import { writable } from 'svelte/store'

export { resizeObserver } from './resize'

type UiExports = typeof Ui
type PopupExports = Pick<UiExports, 'closePopup' | 'getEventPositionElement' | 'popupstore' | 'showPopup'>

// Load the real UI modules at runtime so Svelte and TypeScript check this package through its dependency types.
function loadComponent<K extends keyof UiExports> (name: string): UiExports[K] {
  return jest.requireActual<{ default: UiExports[K] }>(`../../../../../packages/ui/src/components/${name}.svelte`)
    .default
}

export const ButtonIcon = loadComponent<'ButtonIcon'>('ButtonIcon')
export const IconMoreH = loadComponent<'IconMoreH'>('icons/MoreH')
export const IconMoreV = loadComponent<'IconMoreV'>('icons/MoreV')
export const Label = loadComponent<'Label'>('Label')
export const Menu = loadComponent<'Menu'>('Menu')
export const Popup = loadComponent<'Popup'>('Popup')
export const { closePopup, getEventPositionElement, popupstore, showPopup } = jest.requireActual<PopupExports>(
  '../../../../../packages/ui/src/popups'
)
export const { modalStore } = jest.requireActual<Pick<UiExports, 'modalStore'>>('../../../../../packages/ui/src/modals')

export const testing = true
export const checkAdaptiveMatching = (): boolean => false

export const deviceOptionsStore = writable<Ui.DeviceOptions>({
  docWidth: window.innerWidth,
  docHeight: window.innerHeight,
  visibleWidth: window.innerWidth,
  visibleHeight: window.innerHeight,
  offsetTop: 0,
  offsetLeft: 0,
  scale: 1,
  keyboardBaseline: window.innerHeight,
  isPortrait: window.innerHeight >= window.innerWidth,
  isMobile: false,
  navigator: { visible: true, float: false, direction: 'vertical' },
  fontSize: 16,
  size: null,
  sizes: { xs: false, sm: false, md: false, lg: false, xl: false, xxl: false },
  minWidth: false,
  twoRows: false,
  firstDayOfWeek: 1
})
