/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileString } from 'sass'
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
    tick: () => Promise<void>
  }
}

const presenterFilename = resolve(__dirname, 'ProjectSpacePresenter.svelte')
const genericPresenterFilename = resolve(__dirname, 'ProjectPresenter.svelte')
const treeNodeFilename = resolve(__dirname, '../../../../view-resources/src/components/navigator/TreeNode.svelte')
const navGroupFilename = resolve(__dirname, '../../../../../packages/ui/src/components/NavGroup.svelte')
const themeStylesPath = resolve(__dirname, '../../../../../packages/theme/styles')
const projectIdentifier = 'R128'

function accessibleName (element: Element): string {
  function text (node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    if (!(node instanceof Element) || node.getAttribute('aria-hidden') === 'true') return ''
    const ariaLabel = node.getAttribute('aria-label')
    if (ariaLabel !== null) return ariaLabel
    return Array.from(node.childNodes).map(text).join('')
  }
  return text(element).replace(/\s+/g, ' ').trim()
}

async function loadStyles (): Promise<() => void> {
  const prepared = await preprocess(
    readFileSync(presenterFilename, 'utf8'),
    sveltePreprocess({ typescript: { tsconfigFile: false } }),
    { filename: presenterFilename }
  )
  const componentCss =
    compile(prepared.code, {
      filename: presenterFilename,
      generate: 'dom',
      css: 'external'
    }).css?.code ?? ''
  const unscopedComponentCss = componentCss.replace(/\.svelte-[\w-]+/g, '')

  const globalCss = ['panel.scss', '_layouts.scss']
    .map(
      (filename) =>
        compileString(readFileSync(resolve(themeStylesPath, filename), 'utf8'), {
          loadPaths: [themeStylesPath]
        }).css
    )
    .join('\n')
  const style = document.createElement('style')
  style.textContent = `${globalCss}\n${unscopedComponentCss}`
  document.head.append(style)
  return () => {
    style.remove()
  }
}

function navigatorRuntime (): ReturnType<typeof componentRuntime> {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('<span />', resolve(__dirname, 'ProjectNavigatorEmpty.svelte')).default
  const control = runtime.evaluate(
    '<script>export let tooltip</script><button type="button" class="project-control" aria-label={tooltip.label}></button>',
    resolve(__dirname, 'ProjectNavigatorControl.svelte')
  ).default
  const themeStore = {
    subscribe: (run: (value: { dark: boolean }) => void): (() => void) => {
      run({ dark: false })
      return jest.fn()
    }
  }

  runtime.modules.set(resolve(__dirname, '../../project-owners'), {
    showProjectOwners: {
      subscribe: (run: (value: boolean) => void): (() => void) => {
        run(false)
        return jest.fn()
      }
    },
    watchProjectOwnersPreference: jest.fn()
  })
  runtime.modules.set(resolve(__dirname, 'ProjectOwners.svelte'), { default: empty })
  runtime.modules.set('@hcengineering/core', {})
  runtime.modules.set('@hcengineering/platform', { getEmbeddedLabel: (label: string) => label, getResource: jest.fn() })
  runtime.modules.set('@hcengineering/tracker', {})
  runtime.modules.set('@hcengineering/presentation', { IconWithEmoji: empty })
  runtime.modules.set('@hcengineering/view', {
    default: { ids: { IconWithEmoji: 'emoji' }, string: { MoreActions: 'More actions' } }
  })
  runtime.modules.set('@hcengineering/workbench', {})
  runtime.modules.set('@hcengineering/workbench-resources', { SpecialElement: empty })
  runtime.modules.set('..', {
    showPopup: jest.fn(),
    Menu: empty,
    Action: empty,
    Label: empty,
    Component: empty,
    IconDown: 'down',
    IconDownOutline: 'down-outline',
    IconOpenedArrow: 'opened-arrow',
    IconFolderCollapsed: 'folder-collapsed',
    IconFolderExpanded: 'folder-expanded',
    Icon: empty,
    getTreeCollapsed: () => false,
    setTreeCollapsed: jest.fn(),
    tooltip: () => undefined
  })

  const NavGroup = runtime.load(navGroupFilename).default
  runtime.modules.set('@hcengineering/ui', {
    ActionIcon: 'action',
    IconMoreH: 'more',
    Menu: empty,
    showPopup: jest.fn(),
    getTreeCollapsed: () => false,
    NavItem: empty,
    NavGroup,
    ButtonIcon: control,
    getPlatformColorDef: jest.fn(),
    getPlatformColorForTextDef: () => ({ icon: 'color' }),
    themeStore
  })
  const TreeNode = runtime.load(treeNodeFilename).default
  runtime.modules.set('@hcengineering/view-resources', { NavLink: empty, TreeNode })
  return runtime
}

describe('configured Tracker project navigation', () => {
  afterEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  it.each([
    {
      width: 144,
      name: 'Äußerst langer lokalisierter Projektname für eine schmale Navigation'
    },
    {
      width: 360,
      name: 'デスクトップのプロジェクトナビゲーションに表示する非常に長いプロジェクト名'
    }
  ])(
    'places a non-shrinking identifier outside the clipping label with named controls at $width px',
    async ({ width, name }) => {
      const runtime = navigatorRuntime()
      const removeStyles = await loadStyles()
      const ProjectSpacePresenter = runtime.load(presenterFilename).default as ComponentConstructor
      const target = document.createElement('div')
      target.style.width = `${width}px`
      document.body.append(target)
      const component = new ProjectSpacePresenter({
        target,
        props: {
          space: {
            _id: 'project-r128',
            name,
            identifier: projectIdentifier,
            members: [],
            archived: true
          },
          model: { specials: [], icon: 'home' },
          currentSpace: 'project-r128',
          currentSpecial: undefined,
          getActions: async () => [
            { inline: true, icon: 'inline', label: 'Inline action', action: jest.fn() },
            { icon: 'menu', label: 'Menu action', action: jest.fn() }
          ]
        }
      })

      try {
        await Promise.resolve()
        await runtime.tick()
        const button = target.querySelector<HTMLButtonElement>('.hulyNavGroup-header')
        const nameLabel = target.querySelector<HTMLElement>('.overflow-label')
        const nameContainer = target.querySelector<HTMLElement>('.hulyNavGroup-header__label')
        const identifier = target.querySelector<HTMLElement>('.project-identifier')
        const tools = target.querySelector<HTMLElement>('.hulyNavGroup-header__tools')
        expect(button).not.toBeNull()
        expect(nameLabel).not.toBeNull()
        expect(nameContainer).not.toBeNull()
        expect(identifier).not.toBeNull()
        expect(tools).not.toBeNull()
        if (button === null || nameLabel === null || nameContainer === null || identifier === null || tools === null) {
          throw new Error('The configured project navigator row is incomplete')
        }

        expect(getComputedStyle(target).width).toBe(`${width}px`)
        expect(nameLabel.textContent?.replace(/\s+/g, ' ').trim()).toBe(name)
        expect(accessibleName(nameContainer)).toBe(name)
        expect(accessibleName(button)).toBe(`${name} Inline action Menu action`)
        expect(accessibleName(button)).not.toContain(projectIdentifier)
        expect(identifier.textContent).toBe(projectIdentifier)
        expect(identifier.getAttribute('aria-hidden')).toBe('true')
        expect(identifier.parentElement).toBe(nameContainer)
        expect(identifier.closest('.overflow-label')).toBeNull()
        expect(getComputedStyle(identifier).display).not.toBe('none')
        expect(getComputedStyle(identifier).visibility).not.toBe('hidden')
        expect(getComputedStyle(identifier).flexShrink).toBe('0')
        expect(getComputedStyle(identifier).whiteSpace).toBe('nowrap')
        expect(getComputedStyle(nameLabel).overflow).toBe('hidden')
        expect(getComputedStyle(nameLabel).textOverflow).toBe('ellipsis')
        expect(Number.parseFloat(getComputedStyle(nameContainer).minWidth)).toBe(0)
        expect(button.classList.contains('highlighted')).toBe(true)
        expect(getComputedStyle(tools).display).toBe('flex')
        const controls = Array.from(button.querySelectorAll<HTMLElement>('.project-control'))
        expect(controls).toHaveLength(2)
        expect(controls.map((control) => accessibleName(control))).toEqual(['Inline action', 'Menu action'])
      } finally {
        component.$destroy()
        removeStyles()
        target.remove()
      }
    }
  )

  it('leaves the generic archived-project presenter unchanged', () => {
    const runtime = componentRuntime()
    const empty = runtime.evaluate('<span />', resolve(__dirname, 'ProjectPresenterEmpty.svelte')).default
    const status = runtime.evaluate(
      '<span class="project-status">Archiviert – nicht mehr aktiv</span>',
      resolve(__dirname, 'ProjectPresenterStatus.svelte')
    ).default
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
      Label: status,
      getPlatformColorDef: jest.fn(),
      getPlatformColorForTextDef: () => ({ icon: 'color' }),
      themeStore: {
        subscribe: (run: (value: { dark: boolean }) => void): (() => void) => {
          run({ dark: false })
          return jest.fn()
        }
      }
    })
    runtime.modules.set('@hcengineering/view', { default: { ids: { IconWithEmoji: 'emoji' } } })
    runtime.modules.set('@hcengineering/view-resources', { NavLink: empty })
    runtime.modules.set('../../plugin', { default: { icon: { Home: 'home' } } })

    const ProjectPresenter = runtime.load(genericPresenterFilename).default as ComponentConstructor
    const target = document.createElement('div')
    document.body.append(target)
    const name = 'Ein sehr langer Projektname mit übersetztem Archivstatus'
    const component = new ProjectPresenter({
      target,
      props: {
        value: { _id: 'project-r128', name, identifier: projectIdentifier, members: [], archived: true },
        openIssues: false
      }
    })

    try {
      const label = target.querySelector<HTMLElement>('.label')
      expect(label?.textContent?.replace(/\s+/g, ' ').trim()).toBe(`${name} Archiviert – nicht mehr aktiv`)
      expect(target.querySelector('.project-name')).toBeNull()
      expect(target.querySelector('.project-identifier')).toBeNull()
    } finally {
      component.$destroy()
      target.remove()
    }
  })
})
