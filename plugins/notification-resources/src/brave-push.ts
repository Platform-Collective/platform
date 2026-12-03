// SPDX-License-Identifier: EPL-2.0

interface BraveNavigator {
  brave?: { isBrave: () => Promise<boolean> }
}

export async function isBravePushRegistrationFailure (
  error: unknown,
  navigator: Navigator | BraveNavigator
): Promise<boolean> {
  if (error instanceof Error && error.name === 'NotAllowedError') return false
  try {
    return 'brave' in navigator && (await navigator.brave?.isBrave()) === true
  } catch {
    return false
  }
}
