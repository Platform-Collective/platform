// SPDX-License-Identifier: EPL-2.0
import { type BrowserContext, chromium } from '@playwright/test'

const PREFIX = '[LiveQuery]'

/**
 * Repeat the live query warnings of every page in the test output, once per call stack and worker.
 *
 * Playwright loads the configuration in each worker, so hooking the browser there covers the contexts
 * that the specs create themselves as well as the default page.
 */
export function reportLiveQueryWarnings (): void {
  const reported = new Set<string>()
  const watch = (context: BrowserContext): void => {
    context.on('console', (message) => {
      const text = message.text()
      if (!text.startsWith(PREFIX) || reported.has(text)) return
      reported.add(text)
      console.log(text)
    })
  }

  const launch = chromium.launch.bind(chromium)
  chromium.launch = async (options) => {
    const browser = await launch(options)
    const newContext = browser.newContext.bind(browser)
    browser.newContext = async (options) => {
      const context = await newContext(options)
      watch(context)
      return context
    }
    return browser
  }
}
