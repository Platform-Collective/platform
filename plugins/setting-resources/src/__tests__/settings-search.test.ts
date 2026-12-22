// SPDX-License-Identifier: EPL-2.0

import { getEmbeddedLabel } from '@hcengineering/platform'
import { filterSettingsCategories } from '../settings-search'

const profile = { label: getEmbeddedLabel('Profile'), keywords: [getEmbeddedLabel('Email address')] }
const notifications = { label: getEmbeddedLabel('Notifications') }
const categories = [profile, notifications]
const translations = new Map([
  [profile.label, 'Profil'],
  [profile.keywords[0], 'Courriel'],
  [notifications.label, 'Préférences de notification']
])

it('matches localized labels, ignoring case and accents', () => {
  expect(filterSettingsCategories(categories, 'PREFERENCES', translations)).toEqual([notifications])
})

it('matches every token across labels and option keywords', () => {
  expect(filterSettingsCategories(categories, 'courriel profil', translations)).toEqual([profile])
  expect(filterSettingsCategories(categories, 'courriel absent', translations)).toEqual([])
})

it('preserves the original list for a blank query', () => {
  expect(filterSettingsCategories(categories, '  ', translations)).toBe(categories)
})
