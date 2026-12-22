// SPDX-License-Identifier: EPL-2.0
import { type BrowserContext, chromium } from '@playwright/test'

const PREFIX = '[LiveQuery]'

/**
 * Repeat the live query warnings of every page in the test output, once per call site and worker.
 *
 * Playwright loads the configuration in each worker, so hooking the browser there covers the contexts
 * that the specs create themselves as well as the default page.
 */
export function reportLiveQueryWarnings (): void {
  const reported = new Set<string>()
  const watch = (context: BrowserContext): void => {
    context.on('console', (message) => {
      const text = message.text()
      // The first line names the class and the call site; the stack below it depends on the path to that place.
      const [summary] = text.split('\n')
      if (!text.startsWith(PREFIX) || reported.has(summary)) return
      reported.add(summary)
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
