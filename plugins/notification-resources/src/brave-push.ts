// SPDX-License-Identifier: EPL-2.0

interface BraveNavigator extends Navigator {
  brave?: { isBrave: () => Promise<boolean> }
}

export async function isBravePushRegistrationFailure (error: unknown, navigator: BraveNavigator): Promise<boolean> {
  if (error instanceof Error && error.name === 'NotAllowedError') return false
  try {
    return (await navigator.brave?.isBrave()) === true
  } catch {
    return false
  }
}
