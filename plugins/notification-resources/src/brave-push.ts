// SPDX-License-Identifier: EPL-2.0

interface BraveNavigator {
  brave?: { isBrave: () => Promise<boolean> }
}

export async function isBravePushRegistrationFailure (
  error: unknown,
  navigator: Navigator | BraveNavigator
): Promise<boolean> {
  try {
    if (typeof error !== 'object' || error === null || !('name' in error) || error.name !== 'AbortError') return false
    return 'brave' in navigator && (await navigator.brave?.isBrave()) === true
  } catch {
    return false
  }
}
