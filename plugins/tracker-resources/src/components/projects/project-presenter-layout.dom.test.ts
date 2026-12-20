/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
  }
}

const filename = resolve(__dirname, 'ProjectPresenter.svelte')
const projectName = 'A very long project name that must leave its identifier visible on a narrow screen'
const themeStore = {
  subscribe: (run: (value: { dark: boolean }) => void): (() => void) => {
    run({ dark: false })
    return jest.fn()
  }
}

it('keeps the project identifier separate and truncates only the full project name', async () => {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('<span />', resolve(__dirname, 'ProjectPresenterEmpty.svelte')).default
  runtime.modules.set('@hcengineering/core', { getCurrentAccount: jest.fn() })
  runtime.modules.set('@hcengineering/presentation', {
    default: { string: { Archived: 'Archived' } },
    createQuery: () => ({ query: jest.fn() }),
    IconWithEmoji: empty,
    isAdminUser: () => false
  })
  runtime.modules.set('@hcengineering/tracker', {})
  runtime.modules.set('@hcengineering/ui', {
    Icon: empty,
    Label: empty,
    getPlatformColorDef: jest.fn(),
    getPlatformColorForTextDef: () => ({ icon: 'color' }),
    themeStore
  })
  runtime.modules.set('@hcengineering/view', { default: { ids: { IconWithEmoji: 'emoji' } } })
  runtime.modules.set('@hcengineering/view-resources', { NavLink: empty })
  runtime.modules.set('../../plugin', { default: { icon: { Home: 'home' } } })

  const ProjectPresenter = runtime.load(filename).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const component = new ProjectPresenter({
    target,
    props: {
      value: {
        _id: 'project-r128',
        name: projectName,
        identifier: 'R128',
        members: [],
        archived: false
      },
      openIssues: false,
      showIdentifier: true
    }
  })

  try {
    const identifier = target.querySelector<HTMLElement>('.project-identifier')
    const name = target.querySelector<HTMLElement>('.project-name')
    expect(identifier?.textContent).toBe('R128')
    expect(name?.textContent).toBe(projectName)
    expect(name?.contains(identifier as Node)).toBe(false)
    expect(identifier?.parentElement).toBe(name?.parentElement)
    expect(name?.title).toBe(projectName)

    const prepared = await preprocess(
      readFileSync(filename, 'utf8'),
      sveltePreprocess({ typescript: { tsconfigFile: false } }),
      { filename }
    )
    const styles = compile(prepared.code, { filename, generate: 'dom', css: 'external' }).css?.code ?? ''
    const identifierStyles = /\.project-identifier\.svelte-[^{]+\{([^}]*)\}/.exec(styles)?.[1] ?? ''
    const nameStyles = /\.project-name\.svelte-[^{]+\{([^}]*)\}/.exec(styles)?.[1] ?? ''
    expect(identifierStyles).toMatch(/flex-shrink:\s*0/)
    expect(nameStyles).toMatch(/min-width:\s*0/)
    expect(nameStyles).toMatch(/overflow:\s*hidden/)
    expect(nameStyles).toMatch(/text-overflow:\s*ellipsis/)
    expect(nameStyles).toMatch(/white-space:\s*nowrap/)
  } finally {
    component.$destroy()
    target.remove()
  }
})
