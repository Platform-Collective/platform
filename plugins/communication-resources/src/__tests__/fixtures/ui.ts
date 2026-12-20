// SPDX-License-Identifier: EPL-2.0

import { writable } from 'svelte/store'
import type { DeviceOptions } from '@hcengineering/ui'

export { default as ButtonIcon } from '../../../../../packages/ui/src/components/ButtonIcon.svelte'
export { default as IconMoreH } from '../../../../../packages/ui/src/components/icons/MoreH.svelte'
export { default as IconMoreV } from '../../../../../packages/ui/src/components/icons/MoreV.svelte'
export { default as Label } from '../../../../../packages/ui/src/components/Label.svelte'
export { default as Menu } from '../../../../../packages/ui/src/components/Menu.svelte'
export { default as Popup } from '../../../../../packages/ui/src/components/Popup.svelte'
export { resizeObserver } from './resize'

type Ui = typeof import('@hcengineering/ui')

// Load the real stores in Jest without compiling sibling package sources as part of this package.
export const { closePopup, getEventPositionElement, popupstore, showPopup } = jest.requireActual<
Pick<Ui, 'closePopup' | 'getEventPositionElement' | 'popupstore' | 'showPopup'>
>('../../../../../packages/ui/src/popups')
export const { modalStore } = jest.requireActual<Pick<Ui, 'modalStore'>>('../../../../../packages/ui/src/modals')

export const testing = true
export const checkAdaptiveMatching = (): boolean => false

export const deviceOptionsStore = writable<DeviceOptions>({
  docWidth: window.innerWidth,
  docHeight: window.innerHeight,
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
