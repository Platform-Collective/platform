// SPDX-License-Identifier: EPL-2.0

/** Returns the notification mail catalog for a supported recipient preference. */
export function mailTranslationLanguage (preference?: string): 'en' | 'de' | undefined {
  if (typeof preference !== 'string' || preference.trim() === '') return
  try {
    const { language } = new Intl.Locale(preference.trim())
    if (language === 'en' || language === 'de') return language
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return undefined
}
